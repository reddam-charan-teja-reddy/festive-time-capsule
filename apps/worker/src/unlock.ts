import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { dispatchUnlockEmails } from './ses.js';
import { finalizeSealingIfReady, getMeta, handleSealAction } from './seal.js';
import {
  buildSseEventPutItem,
  isTransactionCanceled,
  type WorkerDeps,
  type WorkerEvent,
} from './types.js';

export async function handleUnlockAction(
  event: WorkerEvent,
  deps: WorkerDeps,
): Promise<{ handled: boolean }> {
  const now = Date.now();
  const initial = await getMeta(event.capsuleId, deps);
  if (initial && initial.status === 'OPEN' && initial.sealAt !== undefined && initial.sealAt <= now) {
    await handleSealAction({ action: 'SEAL', capsuleId: event.capsuleId }, deps);
  }
  await finalizeSealingIfReady(event.capsuleId, deps);

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const meta = await getMeta(event.capsuleId, deps);
    if (!meta || meta.unlockAt > now) {
      return { handled: false };
    }
    if (meta.status === 'UNLOCKED') {
      await dispatchUnlockEmails(event.capsuleId, meta, deps);
      return { handled: true };
    }
    if (meta.status !== 'SEALED') {
      return { handled: false };
    }

    const nextSeq = meta.stateVersion + 1;
    try {
      await deps.ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: deps.tableName,
                Key: { PK: `CAP#${event.capsuleId}`, SK: 'META' },
                UpdateExpression:
                  'SET #status = :UNLOCKED, unlockedAt = :now, updatedAt = :now ADD stateVersion :one',
                ConditionExpression:
                  '#status = :SEALED AND unlockAt <= :now AND stateVersion = :expectedVer',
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
            buildSseEventPutItem(
              deps.tableName,
              event.capsuleId,
              nextSeq,
              'CAPSULE_UNLOCKED',
              { unlockedAt: now },
              now,
            ),
          ],
        }),
      );
      break;
    } catch (err) {
      if (isTransactionCanceled(err)) continue;
      throw err;
    }
  }

  const latestMeta = await getMeta(event.capsuleId, deps);
  if (latestMeta && latestMeta.status === 'UNLOCKED') {
    await dispatchUnlockEmails(event.capsuleId, latestMeta, deps);
    return { handled: true };
  }
  return { handled: false };
}
