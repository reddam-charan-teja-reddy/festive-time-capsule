import {
  GetCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import { CreateScheduleCommand, UpdateScheduleCommand } from '@aws-sdk/client-scheduler';
import {
  EVT_TTL_SEC,
  SEALING_GRACE_MS,
  SEALING_NO_ACTIVE_MS,
  type SseEventType,
} from '@festive/shared';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AppError, padSeq } from '../../common/errors.js';
import { AwsService } from '../aws/aws.service.js';
import type { CapsuleMetaRecord, MemberRecord, StagingRecord } from '../aws/types.js';
import { formatSchedulerAt } from '../security/crypto.helpers.js';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export type WorkerAction = 'SEAL' | 'SEALING_FINALIZE' | 'UNLOCK';

export interface WorkerPayload {
  action: WorkerAction;
  capsuleId: string;
  expectedAt?: number;
}

@Injectable()
export class StateMachineService {
  constructor(@Inject(AwsService) private readonly aws: AwsService) {}

  buildSseEventPutItem(
    capsuleId: string,
    seq: number,
    type: (typeof SseEventType)[number],
    payload: Record<string, unknown>,
    now: number,
  ) {
    return {
      Put: {
        TableName: this.aws.tableName,
        Item: {
          PK: `CAP#${capsuleId}`,
          SK: `EVT#${padSeq(seq)}`,
          seq,
          type,
          payload: JSON.stringify(payload),
          createdAt: now,
          ttl: Math.floor(now / 1000) + EVT_TTL_SEC,
        },
        ConditionExpression: 'attribute_not_exists(PK)',
      },
    };
  }

  async getActiveStaging(capsuleId: string, now: number): Promise<StagingRecord[]> {
    return this.aws.queryAll<StagingRecord>({
      TableName: this.aws.tableName,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :stg)',
      FilterExpression: '#status = :active AND expiresAt > :now',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':pk': `CAP#${capsuleId}`,
        ':stg': 'STG#',
        ':active': 'ACTIVE',
        ':now': now,
      },
    });
  }

  async getMeta(capsuleId: string): Promise<CapsuleMetaRecord | null> {
    const res = await this.aws.ddb.send(
      new GetCommand({
        TableName: this.aws.tableName,
        Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
      }),
    );
    return (res.Item as CapsuleMetaRecord | undefined) ?? null;
  }

  async lazySealCheck(initialMeta: CapsuleMetaRecord): Promise<CapsuleMetaRecord> {
    let meta = initialMeta;
    const now = Date.now();

    if (meta.status === 'OPEN' && meta.sealAt && meta.sealAt <= now) {
      if (meta.itemCount + meta.privateNoteCount === 0) {
        await this.skipEmptyAutoSeal(meta.capsuleId, now);
      } else {
        await this.initiateSeal(meta.capsuleId, { confirmGrace: true, isAutoSeal: true });
      }
      meta = (await this.getMeta(meta.capsuleId)) ?? meta;
    }

    if (
      meta.status === 'SEALING' &&
      meta.sealFinalizeAt !== undefined &&
      meta.sealFinalizeAt <= Date.now()
    ) {
      await this.finalizeSeal(meta.capsuleId, Date.now(), false);
      meta = (await this.getMeta(meta.capsuleId)) ?? meta;
    }

    return meta;
  }

  async lazyUnsealCheck(initialMeta: CapsuleMetaRecord): Promise<CapsuleMetaRecord> {
    let meta = await this.lazySealCheck(initialMeta);
    const now = Date.now();
    if (meta.status === 'SEALED' && meta.unlockAt <= now) {
      await this.unlockCapsule(meta.capsuleId, now, false);
      meta = (await this.getMeta(meta.capsuleId)) ?? meta;
    }
    return meta;
  }

  async skipEmptyAutoSeal(capsuleId: string, now: number): Promise<void> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const meta = await this.getMeta(capsuleId);
      if (
        !meta ||
        meta.status !== 'OPEN' ||
        meta.sealAt === undefined ||
        meta.sealAt > now ||
        meta.itemCount + meta.privateNoteCount > 0
      ) {
        return;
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
                    'REMOVE sealAt SET updatedAt = :now ADD stateVersion :one',
                  ConditionExpression:
                    '#status = :OPEN AND attribute_exists(sealAt) AND sealAt <= :now AND itemCount = :zero AND privateNoteCount = :zero AND stateVersion = :expectedVer',
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':OPEN': 'OPEN',
                    ':now': now,
                    ':zero': 0,
                    ':one': 1,
                    ':expectedVer': meta.stateVersion,
                  },
                },
              },
              this.buildSseEventPutItem(
                capsuleId,
                nextSeq,
                'AUTO_SEAL_SKIPPED_EMPTY',
                { sealAt: null },
                now,
              ),
            ],
          }),
        );
        return;
      } catch (err) {
        if (this.isTransactionCanceled(err)) {
          continue;
        }
        throw err;
      }
    }
  }

  async initiateSeal(
    capsuleId: string,
    opts: { confirmGrace?: boolean; isAutoSeal?: boolean } = {},
  ): Promise<{ status: 'SEALING'; sealFinalizeAt: number; stateVersion: number }> {
    const now = Date.now();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const meta = await this.getMeta(capsuleId);
      if (!meta) {
        throw new AppError('CAPSULE_NOT_FOUND', HttpStatus.NOT_FOUND, 'Capsule not found');
      }
      if (meta.status === 'SEALING') {
        if (opts.isAutoSeal) {
          return {
            status: 'SEALING',
            sealFinalizeAt: meta.sealFinalizeAt ?? now,
            stateVersion: meta.stateVersion,
          };
        }
        throw new AppError('CAPSULE_SEALING', HttpStatus.CONFLICT, 'Capsule is already sealing');
      }
      if (meta.status === 'SEALED' || meta.status === 'UNLOCKED') {
        if (opts.isAutoSeal) {
          return {
            status: 'SEALING',
            sealFinalizeAt: meta.sealFinalizeAt ?? now,
            stateVersion: meta.stateVersion,
          };
        }
        throw new AppError('CAPSULE_SEALED', HttpStatus.CONFLICT, 'Capsule is already sealed');
      }

      if (meta.itemCount + meta.privateNoteCount === 0) {
        if (opts.isAutoSeal) {
          await this.skipEmptyAutoSeal(capsuleId, now);
          return { status: 'SEALING', sealFinalizeAt: now, stateVersion: meta.stateVersion };
        }
        throw new AppError(
          'EMPTY_CAPSULE',
          HttpStatus.BAD_REQUEST,
          'Add at least 1 keepsake or private note before sealing',
        );
      }

      const activeStg = await this.getActiveStaging(capsuleId, now);
      if (activeStg.length > 0 && !opts.confirmGrace && !opts.isAutoSeal) {
        const uploaderIds = Array.from(new Set(activeStg.map((s) => s.memberId)));
        const names: string[] = [];
        for (const mId of uploaderIds) {
          const mRes = await this.aws.ddb.send(
            new GetCommand({
              TableName: this.aws.tableName,
              Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${mId}` },
            }),
          );
          names.push((mRes.Item as MemberRecord | undefined)?.displayName ?? 'Member');
        }
        throw new AppError(
          'ACTIVE_UPLOADS_IN_PROGRESS',
          HttpStatus.CONFLICT,
          `${activeStg.length} upload(s) still in progress`,
          { activeUploaders: names },
        );
      }

      const graceMs = activeStg.length > 0 ? SEALING_GRACE_MS : SEALING_NO_ACTIVE_MS;
      const sealFinalizeAt = now + graceMs;
      const nextSeq = meta.stateVersion + 1;

      const conditionExtra = opts.isAutoSeal
        ? ' AND attribute_exists(sealAt) AND sealAt <= :now'
        : '';

      try {
        await this.aws.ddb.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: this.aws.tableName,
                  Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
                  UpdateExpression:
                    'SET #status = :SEALING, sealingStartedAt = :now, sealFinalizeAt = :finalizeAt, updatedAt = :now ADD stateVersion :one',
                  ConditionExpression: `#status = :OPEN AND stateVersion = :expectedVer AND (itemCount > :zero OR privateNoteCount > :zero)${conditionExtra}`,
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':OPEN': 'OPEN',
                    ':SEALING': 'SEALING',
                    ':now': now,
                    ':finalizeAt': sealFinalizeAt,
                    ':zero': 0,
                    ':one': 1,
                    ':expectedVer': meta.stateVersion,
                  },
                },
              },
              this.buildSseEventPutItem(
                capsuleId,
                nextSeq,
                'SEALING',
                { sealFinalizeAt },
                now,
              ),
            ],
          }),
        );

        await this.scheduleWorkerJob(
          'SEALING_FINALIZE',
          capsuleId,
          sealFinalizeAt + 1000,
        );
        return { status: 'SEALING', sealFinalizeAt, stateVersion: nextSeq };
      } catch (err) {
        if (this.isTransactionCanceled(err)) {
          continue;
        }
        throw err;
      }
    }
    throw new AppError('DUPLICATE_CONFLICT', HttpStatus.CONFLICT, 'Concurrent seal conflict');
  }

  async finalizeSeal(
    capsuleId: string,
    now: number,
    noActiveStaging: boolean,
  ): Promise<boolean> {
    let transitioned = false;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const meta = await this.getMeta(capsuleId);
      if (!meta || meta.status !== 'SEALING') {
        return false;
      }
      if (!noActiveStaging && (meta.sealFinalizeAt ?? now + 1) > now) {
        return false;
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
                    'SET #status = :SEALED, sealedAt = :now, updatedAt = :now ADD stateVersion :one',
                  ConditionExpression:
                    '#status = :SEALING AND stateVersion = :expectedVer AND (sealFinalizeAt <= :now OR :noActive = :true)',
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':SEALING': 'SEALING',
                    ':SEALED': 'SEALED',
                    ':now': now,
                    ':one': 1,
                    ':expectedVer': meta.stateVersion,
                    ':noActive': noActiveStaging,
                    ':true': true,
                  },
                },
              },
              this.buildSseEventPutItem(
                capsuleId,
                nextSeq,
                'CAPSULE_SEALED',
                { sealedAt: now },
                now,
              ),
            ],
          }),
        );
        transitioned = true;
        break;
      } catch (err) {
        if (this.isTransactionCanceled(err)) {
          continue;
        }
        throw err;
      }
    }
    return transitioned;
  }

  async unlockCapsule(
    capsuleId: string,
    now: number,
    dispatchEmails: boolean,
  ): Promise<boolean> {
    let unlockedNow = false;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const meta = await this.getMeta(capsuleId);
      if (!meta || meta.unlockAt > now) {
        return false;
      }
      if (meta.status === 'UNLOCKED') {
        break;
      }
      if (meta.status !== 'SEALED') {
        return false;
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
                    'SET #status = :UNLOCKED, unlockedAt = :now, updatedAt = :now ADD stateVersion :one',
                  ConditionExpression:
                    '#status = :SEALED AND stateVersion = :expectedVer AND unlockAt <= :now',
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':SEALED': 'SEALED',
                    ':UNLOCKED': 'UNLOCKED',
                    ':now': now,
                    ':one': 1,
                    ':expectedVer': meta.stateVersion,
                  },
                },
              },
              this.buildSseEventPutItem(
                capsuleId,
                nextSeq,
                'CAPSULE_UNLOCKED',
                { unlockedAt: now },
                now,
              ),
            ],
          }),
        );
        unlockedNow = true;
        break;
      } catch (err) {
        if (this.isTransactionCanceled(err)) {
          continue;
        }
        throw err;
      }
    }

    if (dispatchEmails) {
      await this.dispatchUnlockEmailsOnce(capsuleId);
    }
    return unlockedNow;
  }

  private async dispatchUnlockEmailsOnce(capsuleId: string): Promise<void> {
    const meta = await this.getMeta(capsuleId);
    if (!meta || meta.status !== 'UNLOCKED' || meta.unlockEmailsSent) {
      return;
    }

    const members = await this.aws.queryAll<MemberRecord & { unlockEmailSentAt?: number }>({
      TableName: this.aws.tableName,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :mem)',
      ExpressionAttributeValues: {
        ':pk': `CAP#${capsuleId}`,
        ':mem': 'MEM#',
      },
    });

    const { appOrigin } = await this.aws.getSecrets();
    const recipients = members.filter(
      (m) => typeof m.email === 'string' && m.email.length > 0,
    );

    let allDelivered = true;
    for (let i = 0; i < recipients.length; i += 1) {
      const m = recipients[i]!;
      if (m.unlockEmailSentAt) {
        continue;
      }
      let sent = false;
      try {
        let link = `${appOrigin}/c/${meta.slug}`;
        if (m.encryptedSaveToken) {
          const rawToken = await this.aws.decryptSaveToken(
            m.encryptedSaveToken,
            capsuleId,
            m.memberId,
          );
          link = `${appOrigin}/c/${meta.slug}?key=${rawToken}`;
        }
        const safeLink = escapeHtml(link);
        await this.aws.sendEmail(
          m.email!,
          `${meta.title} is now unlocked!`,
          `<p>Hi ${escapeHtml(m.displayName)},</p><p>Your Festive Time Capsule <strong>${escapeHtml(meta.title)}</strong> is unlocked. Open it with your personal link:</p><p><a href="${safeLink}">${safeLink}</a></p>`,
        );
        sent = true;
      } catch (err) {
        allDelivered = false;
        if (process.env.NODE_ENV !== 'test') {
          console.warn('[unlock-email] Failed for member', m.memberId, (err as Error).message);
        }
      }

      if (sent) {
        await this.aws.ddb
          .send(
            new UpdateCommand({
              TableName: this.aws.tableName,
              Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${m.memberId}` },
              UpdateExpression: 'SET unlockEmailSentAt = :now',
              ExpressionAttributeValues: { ':now': Date.now() },
            }),
          )
          .catch(() => undefined);
      }

      if (process.env.NODE_ENV === 'production' && i < recipients.length - 1) {
        await new Promise((r) => setTimeout(r, 1100));
      }
    }

    if (allDelivered) {
      await this.aws.ddb
        .send(
          new UpdateCommand({
            TableName: this.aws.tableName,
            Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
            UpdateExpression: 'SET unlockEmailsSent = :true',
            ConditionExpression: '#status = :UNLOCKED AND (unlockEmailsSent = :false OR attribute_not_exists(unlockEmailsSent))',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: {
              ':UNLOCKED': 'UNLOCKED',
              ':true': true,
              ':false': false,
            },
          }),
        )
        .catch(() => undefined);
    }
  }

  async runWorkerAction(payload: WorkerPayload): Promise<{ handled: boolean }> {
    const now = Date.now();
    const meta = await this.getMeta(payload.capsuleId);
    if (!meta) {
      return { handled: false };
    }

    if (payload.action === 'SEAL') {
      if (meta.status === 'SEALING' && meta.sealFinalizeAt !== undefined) {
        await this.scheduleWorkerJob('SEALING_FINALIZE', payload.capsuleId, meta.sealFinalizeAt + 1000);
        return { handled: true };
      }
      if (
        meta.status !== 'OPEN' ||
        meta.sealAt === undefined ||
        meta.sealAt > now + 2000 ||
        (payload.expectedAt !== undefined && Math.abs(meta.sealAt - payload.expectedAt) > 2000)
      ) {
        return { handled: false };
      }
      if (meta.itemCount + meta.privateNoteCount === 0) {
        await this.skipEmptyAutoSeal(payload.capsuleId, now);
        return { handled: true };
      }
      await this.initiateSeal(payload.capsuleId, { confirmGrace: true, isAutoSeal: true });
      return { handled: true };
    }

    if (payload.action === 'SEALING_FINALIZE') {
      await this.finalizeSeal(payload.capsuleId, now, false);
      const updated = await this.getMeta(payload.capsuleId);
      if (updated && updated.status === 'SEALED' && now >= updated.unlockAt) {
        await this.unlockCapsule(payload.capsuleId, now, true);
      }
      return { handled: true };
    }

    if (payload.action === 'UNLOCK') {
      const updated = await this.lazySealCheck(meta);
      if (updated.unlockAt > now) {
        return { handled: false };
      }
      await this.unlockCapsule(payload.capsuleId, now, true);
      return { handled: true };
    }

    return { handled: false };
  }

  async scheduleWorkerJob(
    action: WorkerAction,
    capsuleId: string,
    targetEpochMs: number,
  ): Promise<void> {
    if (this.aws.enableLocalScheduler || !this.aws.workerFnArn || !this.aws.schedulerRoleArn) {
      return;
    }

    const suffix =
      action === 'SEAL'
        ? 'seal'
        : action === 'SEALING_FINALIZE'
          ? 'finalize'
          : 'unlock';
    const name = `cap-${capsuleId}-${suffix}`;
    const input = {
      Name: name,
      GroupName: this.aws.scheduleGroupName,
      ScheduleExpression: formatSchedulerAt(targetEpochMs),
      ScheduleExpressionTimezone: 'UTC',
      FlexibleTimeWindow: { Mode: 'OFF' as const },
      ActionAfterCompletion: 'DELETE' as const,
      Target: {
        Arn: this.aws.workerFnArn,
        RoleArn: this.aws.schedulerRoleArn,
        Input: JSON.stringify({
          action,
          capsuleId,
          expectedAt: action === 'SEAL' ? targetEpochMs : undefined,
        }),
      },
    };

    try {
      await this.aws.scheduler.send(new UpdateScheduleCommand(input));
    } catch (err) {
      const errName = (err as { name?: string }).name;
      if (errName === 'ResourceNotFoundException') {
        try {
          await this.aws.scheduler.send(new CreateScheduleCommand(input));
        } catch (createErr) {
          if ((createErr as { name?: string }).name !== 'ConflictException') {
            throw createErr;
          }
        }
        return;
      }
      if (errName === 'ConflictException') {
        return;
      }
      throw err;
    }
  }

  isTransactionCanceled(err: unknown): boolean {
    return (
      typeof err === 'object' &&
      err !== null &&
      (err as { name?: string }).name === 'TransactionCanceledException'
    );
  }
}
