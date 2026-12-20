import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { SEALING_GRACE_MS, SEALING_NO_ACTIVE_MS } from '@festive/shared';
import {
  buildSseEventPutItem,
  type CapsuleMetaItem,
  isTransactionCanceled,
  queryAllItems,
  type StagingItem,
  type WorkerDeps,
  type WorkerEvent,
} from './types.js';
import { handleUnlockAction } from './unlock.js';

export async function getMeta(
  capsuleId: string,
  deps: WorkerDeps,
): Promise<CapsuleMetaItem | null> {
  const res = await deps.ddb.send(
    new GetCommand({
      TableName: deps.tableName,
      Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
    }),
  );
  return (res.Item as CapsuleMetaItem | undefined) ?? null;
}

export async function handleSealAction(
  event: WorkerEvent,
  deps: WorkerDeps,
): Promise<{ handled: boolean }> {
  const now = Date.now();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const meta = await getMeta(event.capsuleId, deps);
    if (!meta) {
      return { handled: false };
    }
    if (meta.status === 'SEALING' && meta.sealFinalizeAt !== undefined) {
      // Recover idempotently if SEAL succeeded in DDB but scheduleFinalizeFn previously failed
      await deps.scheduleFinalizeFn(event.capsuleId, meta.sealFinalizeAt + 1000);
      return { handled: true };
    }
    if (
      meta.status !== 'OPEN' ||
      meta.sealAt === undefined ||
      meta.sealAt > now + 2000 ||
      (event.expectedAt !== undefined &&
        Math.abs(meta.sealAt - event.expectedAt) > 2000)
    ) {
      return { handled: false };
    }

    const nextSeq = meta.stateVersion + 1;
    if (meta.itemCount + meta.privateNoteCount === 0) {
      try {
        await deps.ddb.send(
          new TransactWriteCommand({
            TransactItems: [
              {
                Update: {
                  TableName: deps.tableName,
                  Key: { PK: `CAP#${event.capsuleId}`, SK: 'META' },
                  UpdateExpression:
                    'REMOVE sealAt SET updatedAt = :now ADD stateVersion :one',
                  ConditionExpression:
                    '#status = :OPEN AND attribute_exists(sealAt) AND sealAt <= :nowCheck AND itemCount = :zero AND privateNoteCount = :zero AND stateVersion = :expectedVer',
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':OPEN': 'OPEN',
                    ':now': now,
                    ':nowCheck': now + 2000,
                    ':zero': 0,
                    ':one': 1,
                    ':expectedVer': meta.stateVersion,
                  },
                },
              },
              buildSseEventPutItem(
                deps.tableName,
                event.capsuleId,
                nextSeq,
                'AUTO_SEAL_SKIPPED_EMPTY',
                { sealAt: null },
                now,
              ),
            ],
          }),
        );
        return { handled: true };
      } catch (err) {
        if (isTransactionCanceled(err)) continue;
        throw err;
      }
    }

    const activeItems = await queryAllItems<StagingItem>(deps.ddb, {
      TableName: deps.tableName,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :stg)',
      FilterExpression: '#status = :active AND expiresAt > :now',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':pk': `CAP#${event.capsuleId}`,
        ':stg': 'STG#',
        ':active': 'ACTIVE',
        ':now': now,
      },
    });
    const activeCount = activeItems.length;
    const graceMs = activeCount > 0 ? SEALING_GRACE_MS : SEALING_NO_ACTIVE_MS;
    const sealFinalizeAt = now + graceMs;

    try {
      await deps.ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: deps.tableName,
                Key: { PK: `CAP#${event.capsuleId}`, SK: 'META' },
                UpdateExpression:
                  'SET #status = :SEALING, sealingStartedAt = :now, sealFinalizeAt = :finalizeAt, updatedAt = :now ADD stateVersion :one',
                ConditionExpression:
                  '#status = :OPEN AND attribute_exists(sealAt) AND sealAt <= :nowCheck AND (itemCount > :zero OR privateNoteCount > :zero) AND stateVersion = :expectedVer',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':OPEN': 'OPEN',
                  ':SEALING': 'SEALING',
                  ':now': now,
                  ':nowCheck': now + 2000,
                  ':finalizeAt': sealFinalizeAt,
                  ':zero': 0,
                  ':one': 1,
                  ':expectedVer': meta.stateVersion,
                },
              },
            },
            buildSseEventPutItem(
              deps.tableName,
              event.capsuleId,
              nextSeq,
              'SEALING',
              { sealFinalizeAt },
              now,
            ),
          ],
        }),
      );

      await deps.scheduleFinalizeFn(event.capsuleId, sealFinalizeAt + 1000);
      return { handled: true };
    } catch (err) {
      if (isTransactionCanceled(err)) continue;
      throw err;
    }
  }
  return { handled: false };
}

export async function finalizeSealingIfReady(
  capsuleId: string,
  deps: WorkerDeps,
): Promise<boolean> {
  const now = Date.now();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const meta = await getMeta(capsuleId, deps);
    if (!meta || meta.status !== 'SEALING') {
      return false;
    }
    if ((meta.sealFinalizeAt ?? now + 1) > now) {
      return false;
    }
    const nextSeq = meta.stateVersion + 1;
    try {
      await deps.ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: deps.tableName,
                Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
                UpdateExpression:
                  'SET #status = :SEALED, sealedAt = :now, updatedAt = :now ADD stateVersion :one',
                ConditionExpression:
                  '#status = :SEALING AND sealFinalizeAt <= :now AND stateVersion = :expectedVer',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':SEALING': 'SEALING',
                  ':SEALED': 'SEALED',
                  ':now': now,
                  ':one': 1,
                  ':expectedVer': meta.stateVersion,
                },
              },
            },
            buildSseEventPutItem(
              deps.tableName,
              capsuleId,
              nextSeq,
              'CAPSULE_SEALED',
              { sealedAt: now },
              now,
            ),
          ],
        }),
      );
      return true;
    } catch (err) {
      if (isTransactionCanceled(err)) continue;
      throw err;
    }
  }
  return false;
}

export async function handleSealingFinalizeAction(
  event: WorkerEvent,
  deps: WorkerDeps,
): Promise<{ handled: boolean }> {
  await finalizeSealingIfReady(event.capsuleId, deps);
  const meta = await getMeta(event.capsuleId, deps);
  if (meta && meta.status === 'SEALED' && Date.now() >= meta.unlockAt) {
    await handleUnlockAction({ action: 'UNLOCK', capsuleId: event.capsuleId }, deps);
  }
  return { handled: true };
}
