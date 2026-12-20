import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  type AuthorItemView,
  type AuthorPrivateNoteView,
  type ClaimTokenResponse,
  type DeleteAliasResponse,
  type HostAuthResponse,
  type HostResetPinRequest,
  type HostResetPinResponse,
  type JoinCapsuleRequest,
  type JoinCapsuleResponse,
  MAX_PRIVATE_NOTES_PER_MEMBER,
  type MemberResetPinRequest,
  type MemberResetPinResponse,
  type MeResponse,
  normalizeAnswerPhrase,
  normalizePin,
  PRESENCE_BROADCAST_INTERVAL_MS,
  PRESIGN_GET_TTL_SEC,
  type ReclaimMemberResponse,
  type RecoveryQuestionResponse,
  type RotateTokenResponse,
  type UpdateEmailResponse,
  type UpsertAliasResponse,
} from '@festive/shared';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ulid } from 'ulid';
import { AppError } from '../../common/errors.js';
import { AwsService } from '../aws/aws.service.js';
import type {
  AliasRecord,
  ItemRecord,
  MemberRecord,
  PrivateNoteRecord,
  StoredMediaObject,
  TokenLookupRecord,
} from '../aws/types.js';
import { toRosterMemberStub } from '../capsule/serializers.js';
import {
  generateSaveToken,
  hashSaveToken,
  scryptHashSecret,
  scryptVerifySecret,
} from '../security/crypto.helpers.js';
import { SecurityService } from '../security/security.service.js';
import { StateMachineService } from '../state-machine/state-machine.service.js';

@Injectable()
export class AuthMemberService {
  constructor(
    @Inject(AwsService) private readonly aws: AwsService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(StateMachineService) private readonly stateMachine: StateMachineService,
  ) {}

  async claimToken(
    token: string,
    req: Request,
    res: Response,
  ): Promise<ClaimTokenResponse> {
    await this.security.checkRateLimit('CLAIM', req, 15, 60);

    const tokenHash = hashSaveToken(token.trim());
    const lookupRes = await this.aws.ddb.send(
      new GetCommand({
        TableName: this.aws.tableName,
        Key: { PK: `TOK#${tokenHash}`, SK: 'LOOKUP' },
      }),
    );
    const lookup = lookupRes.Item as TokenLookupRecord | undefined;
    if (!lookup) {
      throw new AppError(
        'INVALID_CREDENTIALS',
        HttpStatus.UNAUTHORIZED,
        'Invalid or expired save link',
      );
    }

    const [meta, member] = await Promise.all([
      this.security.getCapsuleMetaOrThrow(lookup.capsuleId),
      this.security.getMemberOrThrow(lookup.capsuleId, lookup.memberId),
    ]);
    if (member.tokenHash !== tokenHash) {
      throw new AppError(
        'INVALID_CREDENTIALS',
        HttpStatus.UNAUTHORIZED,
        'Save link has been rotated',
      );
    }

    await Promise.all([
      this.security.setSessionCookie(res, meta.capsuleId, member.memberId, member.role),
      this.security.setPasscodeCookie(res, meta.capsuleId),
    ]);

    return {
      capsuleId: meta.capsuleId,
      slug: meta.slug,
      memberId: member.memberId,
      role: member.role,
    };
  }

  async hostAuth(
    capsuleId: string,
    pin: string,
    req: Request,
    res: Response,
  ): Promise<HostAuthResponse> {
    await this.security.checkRateLimit('AUTH', req, 15, 60);
    const meta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    const host = await this.security.getMemberOrThrow(capsuleId, meta.hostMemberId);

    this.security.assertNotLocked(host.pinLockedUntil, 'PIN_LOCKED');

    const valid = await scryptVerifySecret(normalizePin(pin), host.pinHash);
    if (!valid) {
      const attemptsRemaining = await this.security.recordMemberPinFailure(
        capsuleId,
        host.memberId,
      );
      throw new AppError(
        'INVALID_CREDENTIALS',
        HttpStatus.UNAUTHORIZED,
        'Invalid host PIN',
        { attemptsRemaining },
      );
    }

    await this.security.clearMemberPinLockout(capsuleId, host.memberId);
    await Promise.all([
      this.security.setSessionCookie(res, capsuleId, host.memberId, 'HOST'),
      this.security.setPasscodeCookie(res, capsuleId),
    ]);

    return {
      member: toRosterMemberStub(host),
      isHost: true,
    };
  }

  async getRecoveryQuestion(
    capsuleId: string,
    memberId: string,
    req: Request,
  ): Promise<RecoveryQuestionResponse> {
    await this.security.checkRateLimit('RECQ', req, 30, 60);
    const member = await this.security.getMemberOrThrow(capsuleId, memberId);
    return { answerQuestion: member.answerQuestion };
  }

  async getHostRecoveryQuestion(
    capsuleId: string,
    req: Request,
  ): Promise<RecoveryQuestionResponse> {
    await this.security.checkRateLimit('RECQ', req, 30, 60);
    const meta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    const host = await this.security.getMemberOrThrow(capsuleId, meta.hostMemberId);
    return { answerQuestion: host.answerQuestion };
  }

  async hostResetPin(
    capsuleId: string,
    dto: HostResetPinRequest,
    req: Request,
    res: Response,
  ): Promise<HostResetPinResponse> {
    await this.security.checkRateLimit('RESET', req, 15, 60);
    const meta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    this.security.assertNotSample(meta);
    const host = await this.security.getMemberOrThrow(capsuleId, meta.hostMemberId);

    const updated = await this.performPinReset(
      capsuleId,
      meta.slug,
      host,
      dto.answerPhrase,
      dto.newPin,
      dto.rotateToken,
    );

    await Promise.all([
      this.security.setSessionCookie(res, capsuleId, host.memberId, 'HOST'),
      this.security.setPasscodeCookie(res, capsuleId),
    ]);

    return {
      member: toRosterMemberStub(updated.member),
      ...(updated.saveLink ? { hostSecretLink: updated.saveLink } : {}),
    };
  }

  async joinCapsule(
    capsuleId: string,
    dto: JoinCapsuleRequest,
    req: Request,
    res: Response,
  ): Promise<JoinCapsuleResponse> {
    await this.security.checkRateLimit('JOIN', req, 20, 60);
    const initialMeta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    this.security.assertNotSample(initialMeta);
    const meta = await this.stateMachine.lazyUnsealCheck(initialMeta);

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
    const memberId = ulid();
    const token = generateSaveToken();
    const tokenHash = hashSaveToken(token);

    const [pinHash, answerHash, encryptedSaveToken] = await Promise.all([
      scryptHashSecret(normalizePin(dto.pin)),
      scryptHashSecret(normalizeAnswerPhrase(dto.answerPhrase)),
      dto.email
        ? this.aws.encryptSaveToken(token, capsuleId, memberId)
        : Promise.resolve(undefined),
    ]);

    const member: MemberRecord = {
      PK: `CAP#${capsuleId}`,
      SK: `MEM#${memberId}`,
      memberId,
      role: 'MEMBER',
      displayName: dto.displayName,
      pinHash,
      answerQuestion: dto.answerQuestion,
      answerHash,
      tokenHash,
      ...(encryptedSaveToken ? { encryptedSaveToken } : {}),
      ...(dto.email ? { email: dto.email } : {}),
      joinedAt: now,
      lastSeenAt: now,
      dropCount: 0,
      privateNoteCount: 0,
      failedPinAttempts: 0,
      pinLockedUntil: 0,
      failedAnswerAttempts: 0,
      answerLockedUntil: 0,
    };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const freshMeta = await this.security.getCapsuleMetaOrThrow(capsuleId);
      if (freshMeta.status !== 'OPEN') {
        throw new AppError(
          freshMeta.status === 'SEALING' ? 'CAPSULE_SEALING' : 'CAPSULE_SEALED',
          HttpStatus.CONFLICT,
          'Capsule is no longer open for joining',
        );
      }
      const nextSeq = freshMeta.stateVersion + 1;
      try {
        await this.aws.ddb.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Put: {
                  TableName: this.aws.tableName,
                  Item: member,
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
              {
                Put: {
                  TableName: this.aws.tableName,
                  Item: {
                    PK: `TOK#${tokenHash}`,
                    SK: 'LOOKUP',
                    capsuleId,
                    memberId,
                    role: 'MEMBER',
                    createdAt: now,
                  },
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
              {
                Update: {
                  TableName: this.aws.tableName,
                  Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
                  UpdateExpression: 'SET updatedAt = :now ADD stateVersion :one',
                  ConditionExpression: '#status = :OPEN AND stateVersion = :expectedVer',
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':OPEN': 'OPEN',
                    ':now': now,
                    ':one': 1,
                    ':expectedVer': freshMeta.stateVersion,
                  },
                },
              },
              this.stateMachine.buildSseEventPutItem(
                capsuleId,
                nextSeq,
                'MEMBER_JOINED',
                { member: toRosterMemberStub(member, now) },
                now,
              ),
            ],
          }),
        );

        await this.security.setSessionCookie(res, capsuleId, memberId, 'MEMBER');
        const personalSaveLink = await this.security.buildSaveLink(
          freshMeta.slug,
          token,
        );
        return {
          member: toRosterMemberStub(member, now),
          personalSaveLink,
        };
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
      'Concurrent join conflict',
    );
  }

  async reclaimMember(
    capsuleId: string,
    memberId: string,
    pin: string,
    req: Request,
    res: Response,
  ): Promise<ReclaimMemberResponse> {
    await this.security.checkRateLimit('AUTH', req, 15, 60);
    const member = await this.security.getMemberOrThrow(capsuleId, memberId);
    if (member.role === 'HOST') {
      throw new AppError(
        'FORBIDDEN',
        HttpStatus.FORBIDDEN,
        'Host must authenticate via /host/auth',
      );
    }

    this.security.assertNotLocked(member.pinLockedUntil, 'PIN_LOCKED');

    const valid = await scryptVerifySecret(normalizePin(pin), member.pinHash);
    if (!valid) {
      const attemptsRemaining = await this.security.recordMemberPinFailure(
        capsuleId,
        memberId,
      );
      throw new AppError(
        'INVALID_CREDENTIALS',
        HttpStatus.UNAUTHORIZED,
        'Invalid PIN',
        { attemptsRemaining },
      );
    }

    await this.security.clearMemberPinLockout(capsuleId, memberId);
    await this.security.setSessionCookie(res, capsuleId, memberId, 'MEMBER');
    return { member: toRosterMemberStub(member) };
  }

  async memberResetPin(
    capsuleId: string,
    dto: MemberResetPinRequest,
    req: Request,
    res: Response,
  ): Promise<MemberResetPinResponse> {
    await this.security.checkRateLimit('RESET', req, 15, 60);
    const meta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    this.security.assertNotSample(meta);

    const member = await this.security.getMemberOrThrow(capsuleId, dto.memberId);
    if (member.role === 'HOST') {
      throw new AppError(
        'FORBIDDEN',
        HttpStatus.FORBIDDEN,
        'Host must reset PIN via /host/reset-pin',
      );
    }

    const updated = await this.performPinReset(
      capsuleId,
      meta.slug,
      member,
      dto.answerPhrase,
      dto.newPin,
      dto.rotateToken,
    );

    await this.security.setSessionCookie(res, capsuleId, member.memberId, 'MEMBER');
    return {
      member: toRosterMemberStub(updated.member),
      ...(updated.saveLink ? { personalSaveLink: updated.saveLink } : {}),
    };
  }

  private async performPinReset(
    capsuleId: string,
    slug: string,
    member: MemberRecord,
    rawAnswerPhrase: string,
    rawNewPin: string,
    rotateToken?: boolean,
  ): Promise<{ member: MemberRecord; saveLink?: string }> {
    this.security.assertNotLocked(member.answerLockedUntil, 'ANSWER_LOCKED');

    const valid = await scryptVerifySecret(
      normalizeAnswerPhrase(rawAnswerPhrase),
      member.answerHash,
    );
    if (!valid) {
      const attemptsRemaining = await this.security.recordMemberAnswerFailure(
        capsuleId,
        member.memberId,
      );
      throw new AppError(
        'INVALID_CREDENTIALS',
        HttpStatus.UNAUTHORIZED,
        'Incorrect recovery answer',
        { attemptsRemaining },
      );
    }

    const newPinHash = await scryptHashSecret(normalizePin(rawNewPin));
    await this.aws.ddb.send(
      new UpdateCommand({
        TableName: this.aws.tableName,
        Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${member.memberId}` },
        UpdateExpression:
          'SET pinHash = :ph, failedAnswerAttempts = :z, answerLockedUntil = :z, failedPinAttempts = :z, pinLockedUntil = :z',
        ExpressionAttributeValues: {
          ':ph': newPinHash,
          ':z': 0,
        },
      }),
    );

    let saveLink: string | undefined;
    if (rotateToken) {
      const rotated = await this.rotateMemberTokenInternal(
        capsuleId,
        slug,
        member,
      );
      saveLink = rotated.personalSaveLink;
    }

    return {
      member: {
        ...member,
        pinHash: newPinHash,
        failedAnswerAttempts: 0,
        answerLockedUntil: 0,
        failedPinAttempts: 0,
        pinLockedUntil: 0,
      },
      saveLink,
    };
  }

  async rotateToken(
    capsuleId: string,
    memberId: string,
  ): Promise<RotateTokenResponse> {
    const meta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    this.security.assertNotSample(meta);
    const member = await this.security.getMemberOrThrow(capsuleId, memberId);
    return this.rotateMemberTokenInternal(capsuleId, meta.slug, member);
  }

  private async rotateMemberTokenInternal(
    capsuleId: string,
    slug: string,
    member: MemberRecord,
    forceEncrypt = false,
    emailUpdate?: string,
  ): Promise<RotateTokenResponse> {
    const now = Date.now();
    const newToken = generateSaveToken();
    const newTokenHash = hashSaveToken(newToken);
    const shouldEncrypt = forceEncrypt || Boolean(member.email) || emailUpdate !== undefined;
    const encryptedSaveToken = shouldEncrypt
      ? await this.aws.encryptSaveToken(newToken, capsuleId, member.memberId)
      : undefined;

    await this.aws.ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Delete: {
              TableName: this.aws.tableName,
              Key: { PK: `TOK#${member.tokenHash}`, SK: 'LOOKUP' },
            },
          },
          {
            Put: {
              TableName: this.aws.tableName,
              Item: {
                PK: `TOK#${newTokenHash}`,
                SK: 'LOOKUP',
                capsuleId,
                memberId: member.memberId,
                role: member.role,
                createdAt: now,
              },
              ConditionExpression: 'attribute_not_exists(PK)',
            },
          },
          {
            Update: {
              TableName: this.aws.tableName,
              Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${member.memberId}` },
              UpdateExpression: encryptedSaveToken
                ? emailUpdate !== undefined
                  ? 'SET tokenHash = :th, encryptedSaveToken = :est, email = :email'
                  : 'SET tokenHash = :th, encryptedSaveToken = :est'
                : 'SET tokenHash = :th REMOVE encryptedSaveToken',
              ConditionExpression: 'tokenHash = :oldTokenHash',
              ExpressionAttributeValues: {
                ':th': newTokenHash,
                ':oldTokenHash': member.tokenHash,
                ...(encryptedSaveToken ? { ':est': encryptedSaveToken } : {}),
                ...(emailUpdate !== undefined ? { ':email': emailUpdate } : {}),
              },
            },
          },
        ],
      }),
    );

    const personalSaveLink = await this.security.buildSaveLink(slug, newToken);
    return { personalSaveLink };
  }

  async getMe(capsuleId: string, callerId: string): Promise<MeResponse> {
    const rawMeta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    const meta = await this.stateMachine.lazyUnsealCheck(rawMeta);
    const member = await this.security.getMemberOrThrow(capsuleId, callerId);

    const aliasRows = await this.aws.queryAll<AliasRecord>({
      TableName: this.aws.tableName,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :ak)',
      ExpressionAttributeValues: {
        ':pk': `CAP#${capsuleId}`,
        ':ak': `ALIAS#${callerId}#`,
      },
    });

    const aliases: Record<string, string> = {};
    for (const row of aliasRows) {
      aliases[row.targetId] = row.aliasName;
    }

    let ownItems: AuthorItemView[] = [];
    let ownPrivateNotes: AuthorPrivateNoteView[] = [];

    if (meta.status === 'OPEN') {
      const [itemRows, noteRows] = await Promise.all([
        this.aws.queryAll<ItemRecord>({
          TableName: this.aws.tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :item)',
          ExpressionAttributeValues: { ':pk': `CAP#${capsuleId}`, ':item': 'ITEM#' },
        }),
        this.aws.queryAll<PrivateNoteRecord>({
          TableName: this.aws.tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :note)',
          ExpressionAttributeValues: { ':pk': `CAP#${capsuleId}`, ':note': 'NOTE#' },
        }),
      ]);

      ownItems = await Promise.all(
        itemRows
          .filter((i) => i.authorMemberId === callerId)
          .sort((a, b) => a.createdAt - b.createdAt)
          .map(async (item) => ({
            itemId: item.itemId,
            authorMemberId: item.authorMemberId,
            ...(item.creditedName ? { creditedName: item.creditedName } : {}),
            type: item.type,
            ...(item.text !== undefined ? { text: item.text } : {}),
            ...(item.targetName ? { targetName: item.targetName } : {}),
            mediaItems: await this.presignAuthorMedia(item.mediaItems),
            totalBytes: item.totalBytes,
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
          })),
      );

      ownPrivateNotes = await Promise.all(
        noteRows
          .filter((n) => n.senderMemberId === callerId)
          .sort((a, b) => a.createdAt - b.createdAt)
          .map(async (note) => ({
            noteId: note.noteId,
            senderMemberId: note.senderMemberId,
            recipientMemberIds: note.recipientMemberIds,
            keepVisibleToSender: note.keepVisibleToSender,
            attachmentType: note.attachmentType,
            ...(note.text !== undefined ? { text: note.text } : {}),
            mediaItems: await this.presignAuthorMedia(note.mediaItems),
            totalBytes: note.totalBytes,
            createdAt: note.createdAt,
            updatedAt: note.updatedAt,
          })),
      );
    }

    return {
      member: {
        ...toRosterMemberStub(member),
        hasEmail: Boolean(member.email),
        privateNoteCount: member.privateNoteCount ?? 0,
      },
      aliases,
      ownItems,
      ownPrivateNotes,
    };
  }

  private async presignAuthorMedia(mediaItems: StoredMediaObject[]) {
    return Promise.all(
      mediaItems.map(async (m) => ({
        key: m.key,
        mimeType: m.mimeType,
        sizeBytes: m.sizeBytes,
        order: m.order,
        previewUrl: await getSignedUrl(
          this.aws.s3,
          new GetObjectCommand({
            Bucket: this.aws.mediaBucket,
            Key: m.key,
            ResponseContentType: m.mimeType,
            ResponseContentDisposition: 'inline',
          }),
          { expiresIn: PRESIGN_GET_TTL_SEC },
        ),
      })),
    );
  }

  async updateEmail(
    capsuleId: string,
    memberId: string,
    email: string | null,
  ): Promise<UpdateEmailResponse> {
    const meta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    this.security.assertNotSample(meta);
    const member = await this.security.getMemberOrThrow(capsuleId, memberId);

    if (email === null) {
      await this.aws.ddb.send(
        new UpdateCommand({
          TableName: this.aws.tableName,
          Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${memberId}` },
          UpdateExpression: 'REMOVE email, encryptedSaveToken',
        }),
      );
      return { hasEmail: false };
    }

    let personalSaveLink: string | undefined;
    if (!member.encryptedSaveToken) {
      const rotated = await this.rotateMemberTokenInternal(
        capsuleId,
        meta.slug,
        member,
        true,
        email,
      );
      personalSaveLink = rotated.personalSaveLink;
    } else {
      await this.aws.ddb.send(
        new UpdateCommand({
          TableName: this.aws.tableName,
          Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${memberId}` },
          UpdateExpression: 'SET email = :email',
          ExpressionAttributeValues: { ':email': email },
        }),
      );
    }

    return {
      hasEmail: true,
      ...(personalSaveLink ? { personalSaveLink } : {}),
    };
  }

  async heartbeatPresence(capsuleId: string, memberId: string): Promise<void> {
    const initialMeta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    this.security.assertNotSample(initialMeta);
    const now = Date.now();
    const res = await this.aws.ddb.send(
      new UpdateCommand({
        TableName: this.aws.tableName,
        Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${memberId}` },
        UpdateExpression: 'SET lastSeenAt = :now',
        ExpressionAttributeValues: { ':now': now },
        ReturnValues: 'ALL_OLD',
      }),
    );
    const prevLastSeenAt = Number(res.Attributes?.lastSeenAt ?? 0);
    if (prevLastSeenAt < now - PRESENCE_BROADCAST_INTERVAL_MS) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const meta = await this.stateMachine.getMeta(capsuleId);
        if (!meta) return;
        const nextSeq = meta.stateVersion + 1;
        try {
          await this.aws.ddb.send(
            new TransactWriteCommand({
              TransactItems: [
                {
                  Update: {
                    TableName: this.aws.tableName,
                    Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
                    UpdateExpression: 'SET updatedAt = :now ADD stateVersion :one',
                    ConditionExpression: 'stateVersion = :expectedVer',
                    ExpressionAttributeValues: {
                      ':now': now,
                      ':one': 1,
                      ':expectedVer': meta.stateVersion,
                    },
                  },
                },
                this.stateMachine.buildSseEventPutItem(
                  capsuleId,
                  nextSeq,
                  'PRESENCE_UPDATED',
                  { memberId, lastSeenAt: now },
                  now,
                ),
              ],
            }),
          );
          return;
        } catch (err) {
          if (this.stateMachine.isTransactionCanceled(err)) continue;
          return;
        }
      }
    }
  }

  async upsertAlias(
    capsuleId: string,
    callerId: string,
    targetMemberId: string,
    aliasName: string,
  ): Promise<UpsertAliasResponse> {
    const meta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    this.security.assertNotSample(meta);
    await this.security.getMemberOrThrow(capsuleId, targetMemberId);

    await this.aws.ddb.send(
      new PutCommand({
        TableName: this.aws.tableName,
        Item: {
          PK: `CAP#${capsuleId}`,
          SK: `ALIAS#${callerId}#${targetMemberId}`,
          viewerId: callerId,
          targetId: targetMemberId,
          aliasName,
          updatedAt: Date.now(),
        },
      }),
    );

    return { targetMemberId, aliasName };
  }

  async deleteAlias(
    capsuleId: string,
    callerId: string,
    targetMemberId: string,
  ): Promise<DeleteAliasResponse> {
    const meta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    this.security.assertNotSample(meta);

    await this.aws.ddb.send(
      new DeleteCommand({
        TableName: this.aws.tableName,
        Key: {
          PK: `CAP#${capsuleId}`,
          SK: `ALIAS#${callerId}#${targetMemberId}`,
        },
      }),
    );

    return { targetMemberId, removed: true };
  }
}
