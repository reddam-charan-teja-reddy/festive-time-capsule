import { DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import { HeadBucketCommand } from '@aws-sdk/client-s3';
import { DeleteScheduleCommand } from '@aws-sdk/client-scheduler';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import {
  type CapsulePublicView,
  type CreateCapsuleRequest,
  type CreateCapsuleResponse,
  type ExtendSealResponse,
  type HealthResponse,
  isValidRoomCode,
  MAX_PRIVATE_NOTES_PER_MEMBER,
  normalizeAnswerPhrase,
  normalizeEntryPasscode,
  normalizePin,
  normalizeRoomCode,
  type ResolveCapsuleResponse,
  type SealCapsuleResponse,
  validateCapsuleTimestamps,
} from '@festive/shared';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ulid } from 'ulid';
import { AppError } from '../../common/errors.js';
import { AwsService } from '../aws/aws.service.js';
import type { CapsuleMetaRecord, ItemRecord, MemberRecord } from '../aws/types.js';
import {
  generateRoomCode,
  generateSaveToken,
  generateSlug,
  hashSaveToken,
  scryptHashSecret,
  scryptVerifySecret,
} from '../security/crypto.helpers.js';
import { SecurityService } from '../security/security.service.js';
import { StateMachineService } from '../state-machine/state-machine.service.js';
import {
  toCapsulePublicMeta,
  toRosterMemberStub,
  toWrappedItemStub,
} from './serializers.js';

@Injectable()
export class CapsuleService {
  constructor(
    @Inject(AwsService) private readonly aws: AwsService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(StateMachineService) private readonly stateMachine: StateMachineService,
  ) {}

  async health(): Promise<HealthResponse> {
    let ddbOk = false;
    let s3Ok = false;
    try {
      await this.aws.ddb.send(
        new DescribeTableCommand({ TableName: this.aws.tableName }),
      );
      ddbOk = true;
    } catch {
      ddbOk = false;
    }
    try {
      await this.aws.s3.send(new HeadBucketCommand({ Bucket: this.aws.mediaBucket }));
      s3Ok = true;
    } catch {
      s3Ok = false;
    }
    if (!ddbOk || !s3Ok) {
      throw new AppError(
        'VALIDATION_ERROR',
        HttpStatus.SERVICE_UNAVAILABLE,
        `Health check degraded (ddb=${ddbOk}, s3=${s3Ok})`,
      );
    }
    return {
      ok: true,
      serverNow: Date.now(),
      deps: { ddb: 'ok', s3: 'ok' },
    };
  }

  async createCapsule(
    dto: CreateCapsuleRequest,
    req: Request,
    res: Response,
  ): Promise<CreateCapsuleResponse> {
    await this.security.checkRateLimit('CREATE', req, 5, 3600);

    const now = Date.now();
    const tsValidation = validateCapsuleTimestamps({
      now,
      sealAt: dto.sealAt ?? null,
      unlockAt: dto.unlockAt,
    });
    if (!tsValidation.valid) {
      throw new AppError('VALIDATION_ERROR', HttpStatus.BAD_REQUEST, tsValidation.reason);
    }

    const capsuleId = ulid();
    const hostMemberId = ulid();
    const hostToken = generateSaveToken();
    const hostTokenHash = hashSaveToken(hostToken);

    const [pinHash, answerHash, entryPasscodeHash, encryptedSaveToken] =
      await Promise.all([
        scryptHashSecret(normalizePin(dto.hostPin)),
        scryptHashSecret(normalizeAnswerPhrase(dto.hostAnswerPhrase)),
        dto.entryPasscode
          ? scryptHashSecret(normalizeEntryPasscode(dto.entryPasscode))
          : Promise.resolve(undefined),
        dto.hostEmail
          ? this.aws.encryptSaveToken(hostToken, capsuleId, hostMemberId)
          : Promise.resolve(undefined),
      ]);

    let createdMeta: CapsuleMetaRecord | null = null;
    let createdHost: MemberRecord | null = null;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const roomCode = generateRoomCode();
      const slug = generateSlug(dto.title, roomCode);
      const meta: CapsuleMetaRecord = {
        PK: `CAP#${capsuleId}`,
        SK: 'META',
        capsuleId,
        slug,
        roomCode,
        title: dto.title,
        theme: dto.theme,
        ...(dto.customThemeLabel ? { customThemeLabel: dto.customThemeLabel } : {}),
        status: 'OPEN',
        ...(dto.sealAt !== undefined && dto.sealAt !== null ? { sealAt: dto.sealAt } : {}),
        unlockAt: dto.unlockAt,
        unlockEmailsSent: false,
        occasionTimezone: dto.occasionTimezone,
        hostMemberId,
        settings: {
          allowedTypes: dto.allowedTypes,
          allowPrivateNotes: dto.allowPrivateNotes,
          maxDropsPerMember: dto.maxDropsPerMember,
          maxPrivateNotes: MAX_PRIVATE_NOTES_PER_MEMBER,
          ...(entryPasscodeHash ? { entryPasscodeHash } : {}),
        },
        totalBytes: 0,
        itemCount: 0,
        privateNoteCount: 0,
        stateVersion: 1,
        isSample: false,
        createdAt: now,
        updatedAt: now,
      };

      const hostMember: MemberRecord = {
        PK: `CAP#${capsuleId}`,
        SK: `MEM#${hostMemberId}`,
        memberId: hostMemberId,
        role: 'HOST',
        displayName: dto.hostDisplayName,
        pinHash,
        answerQuestion: dto.hostAnswerQuestion,
        answerHash,
        tokenHash: hostTokenHash,
        ...(encryptedSaveToken ? { encryptedSaveToken } : {}),
        ...(dto.hostEmail ? { email: dto.hostEmail } : {}),
        joinedAt: now,
        lastSeenAt: now,
        dropCount: 0,
        privateNoteCount: 0,
        failedPinAttempts: 0,
        pinLockedUntil: 0,
        failedAnswerAttempts: 0,
        answerLockedUntil: 0,
      };

      try {
        await this.aws.ddb.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: this.aws.tableName,
                  Item: {
                    PK: `SLUG#${slug}`,
                    SK: 'LOCK',
                    capsuleId,
                    slug,
                    createdAt: now,
                  },
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
              {
                Put: {
                  TableName: this.aws.tableName,
                  Item: {
                    PK: `CODE#${roomCode}`,
                    SK: 'LOCK',
                    capsuleId,
                    roomCode,
                    createdAt: now,
                  },
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
              {
                Put: {
                  TableName: this.aws.tableName,
                  Item: meta,
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
              {
                Put: {
                  TableName: this.aws.tableName,
                  Item: hostMember,
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
              {
                Put: {
                  TableName: this.aws.tableName,
                  Item: {
                    PK: `TOK#${hostTokenHash}`,
                    SK: 'LOOKUP',
                    capsuleId,
                    memberId: hostMemberId,
                    role: 'HOST',
                    createdAt: now,
                  },
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
            ],
          }),
        );
        createdMeta = meta;
        createdHost = hostMember;
        break;
      } catch (err) {
        if (this.stateMachine.isTransactionCanceled(err)) {
          continue;
        }
        throw err;
      }
    }

    if (!createdMeta || !createdHost) {
      throw new AppError(
        'DUPLICATE_CONFLICT',
        HttpStatus.CONFLICT,
        'Unable to allocate unique room code',
      );
    }

    if (createdMeta.sealAt !== undefined) {
      await this.stateMachine.scheduleWorkerJob('SEAL', capsuleId, createdMeta.sealAt);
    }
    await this.stateMachine.scheduleWorkerJob('UNLOCK', capsuleId, createdMeta.unlockAt);

    await Promise.all([
      this.security.setSessionCookie(res, capsuleId, hostMemberId, 'HOST'),
      this.security.setPasscodeCookie(res, capsuleId),
    ]);

    const hostSecretLink = await this.security.buildSaveLink(
      createdMeta.slug,
      hostToken,
    );

    return {
      capsule: toCapsulePublicMeta(createdMeta),
      member: toRosterMemberStub(createdHost, now),
      hostSecretLink,
    };
  }

  async resolveCapsule(
    codeOrSlug: string,
    req: Request,
  ): Promise<ResolveCapsuleResponse> {
    await this.security.checkRateLimit('RESOLVE', req, 30, 60);

    const normalizedCode = normalizeRoomCode(codeOrSlug);
    let capsuleId: string | undefined;

    if (isValidRoomCode(normalizedCode)) {
      const codeRes = await this.aws.ddb.send(
        new GetCommand({
          TableName: this.aws.tableName,
          Key: { PK: `CODE#${normalizedCode}`, SK: 'LOCK' },
        }),
      );
      capsuleId = codeRes.Item?.capsuleId as string | undefined;
    }

    if (!capsuleId) {
      const slug = codeOrSlug.trim().toLowerCase();
      const slugRes = await this.aws.ddb.send(
        new GetCommand({
          TableName: this.aws.tableName,
          Key: { PK: `SLUG#${slug}`, SK: 'LOCK' },
        }),
      );
      capsuleId = slugRes.Item?.capsuleId as string | undefined;
    }

    if (!capsuleId) {
      throw new AppError(
        'CAPSULE_NOT_FOUND',
        HttpStatus.NOT_FOUND,
        'Capsule not found',
      );
    }

    const rawMeta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    const meta = await this.stateMachine.lazyUnsealCheck(rawMeta);
    const requiresPasscode = Boolean(meta.settings.entryPasscodeHash);
    let hasPasscodeClearance = !requiresPasscode;
    if (requiresPasscode) {
      hasPasscodeClearance = await this.security.readPasscodeCookie(req, capsuleId);
    }

    return {
      capsuleId: meta.capsuleId,
      slug: meta.slug,
      title: meta.title,
      theme: meta.theme,
      status: meta.status,
      requiresPasscode,
      hasPasscodeClearance,
    };
  }

  async verifyPasscode(
    capsuleId: string,
    entryPasscode: string,
    req: Request,
    res: Response,
  ): Promise<{ ok: true }> {
    await this.security.checkRateLimit('PASS', req, 15, 60);
    await this.security.checkPasscodeLock(capsuleId, req);

    const meta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    if (!meta.settings.entryPasscodeHash) {
      await this.security.setPasscodeCookie(res, capsuleId);
      return { ok: true };
    }

    const valid = await scryptVerifySecret(
      normalizeEntryPasscode(entryPasscode),
      meta.settings.entryPasscodeHash,
    );
    if (!valid) {
      const attemptsRemaining = await this.security.recordPasscodeFailure(
        capsuleId,
        req,
      );
      throw new AppError(
        'INVALID_PASSCODE',
        HttpStatus.UNAUTHORIZED,
        'Incorrect entry passcode',
        { attemptsRemaining },
      );
    }

    await this.security.clearPasscodeLock(capsuleId, req);
    await this.security.setPasscodeCookie(res, capsuleId);
    return { ok: true };
  }

  async getPublicView(initialMeta: CapsuleMetaRecord): Promise<CapsulePublicView> {
    const meta = await this.stateMachine.lazyUnsealCheck(initialMeta);
    const now = Date.now();

    const [rawMembers, rawItems] = await Promise.all([
      this.aws.queryAll<MemberRecord>({
        TableName: this.aws.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :mem)',
        ExpressionAttributeValues: {
          ':pk': `CAP#${meta.capsuleId}`,
          ':mem': 'MEM#',
        },
      }),
      this.aws.queryAll<ItemRecord>({
        TableName: this.aws.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :item)',
        ExpressionAttributeValues: {
          ':pk': `CAP#${meta.capsuleId}`,
          ':item': 'ITEM#',
        },
      }),
    ]);

    const members = rawMembers
      .map((m) => toRosterMemberStub(m, now))
      .sort((a, b) => a.joinedAt - b.joinedAt);

    const items = rawItems
      .map((item) => toWrappedItemStub(item))
      .sort((a, b) => a.createdAt - b.createdAt);

    return {
      capsule: toCapsulePublicMeta(meta),
      serverNow: now,
      members,
      items,
    };
  }

  async extendSeal(
    capsuleId: string,
    newSealAt: number | null,
  ): Promise<ExtendSealResponse> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const meta = await this.stateMachine.lazySealCheck(
        await this.security.getCapsuleMetaOrThrow(capsuleId),
      );
      this.security.assertNotSample(meta);

      if (meta.status === 'SEALING') {
        throw new AppError(
          'CAPSULE_SEALING',
          HttpStatus.CONFLICT,
          'Capsule is currently sealing',
        );
      }
      if (meta.status !== 'OPEN') {
        throw new AppError(
          'CAPSULE_SEALED',
          HttpStatus.CONFLICT,
          'Capsule is already sealed',
        );
      }

      const now = Date.now();
      if (newSealAt !== null && (newSealAt <= now || newSealAt >= meta.unlockAt)) {
        throw new AppError(
          'VALIDATION_ERROR',
          HttpStatus.BAD_REQUEST,
          'sealAt must be strictly between now and unlockAt',
        );
      }

      const nextSeq = meta.stateVersion + 1;
      try {
        await this.aws.ddb.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: this.aws.tableName,
                  Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
                  UpdateExpression:
                    newSealAt !== null
                      ? 'SET sealAt = :sealAt, updatedAt = :now ADD stateVersion :one'
                      : 'REMOVE sealAt SET updatedAt = :now ADD stateVersion :one',
                  ConditionExpression:
                    newSealAt !== null
                      ? '#status = :OPEN AND stateVersion = :expectedVer AND :sealAt > :now AND :sealAt < unlockAt'
                      : '#status = :OPEN AND stateVersion = :expectedVer',
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':OPEN': 'OPEN',
                    ':now': now,
                    ':one': 1,
                    ':expectedVer': meta.stateVersion,
                    ...(newSealAt !== null ? { ':sealAt': newSealAt } : {}),
                  },
                },
              },
              this.stateMachine.buildSseEventPutItem(
                capsuleId,
                nextSeq,
                'SEAL_EXTENDED',
                { sealAt: newSealAt },
                now,
              ),
            ],
          }),
        );

        if (newSealAt !== null) {
          await this.stateMachine.scheduleWorkerJob('SEAL', capsuleId, newSealAt);
        } else if (!this.aws.enableLocalScheduler) {
          try {
            await this.aws.scheduler.send(
              new DeleteScheduleCommand({
                Name: `cap-${capsuleId}-seal`,
                GroupName: this.aws.scheduleGroupName,
              }),
            );
          } catch {
            // Ignore ResourceNotFoundException
          }
        }

        return { sealAt: newSealAt, stateVersion: nextSeq };
      } catch (err) {
        if (this.stateMachine.isTransactionCanceled(err)) {
          continue;
        }
        throw err;
      }
    }

    throw new AppError(
      'DUPLICATE_CONFLICT',
      HttpStatus.CONFLICT,
      'Concurrent seal update conflict',
    );
  }

  async sealCapsule(
    capsuleId: string,
    confirmGrace?: boolean,
  ): Promise<SealCapsuleResponse> {
    const meta = await this.stateMachine.lazySealCheck(
      await this.security.getCapsuleMetaOrThrow(capsuleId),
    );
    this.security.assertNotSample(meta);
    return this.stateMachine.initiateSeal(capsuleId, { confirmGrace });
  }
}
