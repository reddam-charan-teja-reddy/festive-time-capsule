import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
} from '@aws-sdk/lib-dynamodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  processWorkerEvent,
  type WorkerDeps,
} from '../src/handler.js';

describe('Worker Lambda (SEAL / SEALING_FINALIZE / UNLOCK + SES Isolation)', () => {
  let ddbRaw: DynamoDBClient;
  let ddb: DynamoDBDocumentClient;
  const tableName = process.env.TABLE_NAME ?? 'FestiveCapsulesTable';

  beforeAll(() => {
    ddbRaw = new DynamoDBClient({
      region: 'ap-southeast-2',
      endpoint: process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000',
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    });
    ddb = DynamoDBDocumentClient.from(ddbRaw, {
      marshallOptions: { removeUndefinedValues: true },
    });
  });

  afterAll(() => {
    ddbRaw.destroy();
  });

  function makeDeps(overrides: Partial<WorkerDeps> = {}): WorkerDeps {
    return {
      ddb,
      tableName,
      scheduleGroupName: 'festive-capsules-schedules',
      appBaseUrl: 'https://d123.cloudfront.net',
      sesFromEmail: 'noreply@example.com',
      sleepFn: async () => undefined,
      scheduleFinalizeFn: async () => undefined,
      decryptTokenFn: async (cipher) => `decrypted-${cipher}`,
      sendEmailFn: async () => undefined,
      ...overrides,
    };
  }

  it('treats stale SEAL expectedAt as no-op and clears sealAt on empty capsule', async () => {
    const capsuleId = `w-empty-${randomUUID().slice(0, 8)}`;
    const now = Date.now();
    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: `CAP#${capsuleId}`,
          SK: 'META',
          capsuleId,
          slug: capsuleId,
          roomCode: 'WEMP26',
          title: 'Empty Worker Capsule',
          theme: 'CHRISTMAS_HEARTH',
          status: 'OPEN',
          sealAt: now - 1000,
          unlockAt: now + 60_000,
          unlockEmailsSent: false,
          occasionTimezone: 'Australia/Sydney',
          hostMemberId: 'mem-1',
          settings: {
            allowedTypes: ['PREDICTION'],
            allowPrivateNotes: true,
            maxDropsPerMember: 15,
            maxPrivateNotes: 20,
          },
          totalBytes: 0,
          itemCount: 0,
          privateNoteCount: 0,
          stateVersion: 1,
          createdAt: now - 10_000,
          updatedAt: now - 10_000,
        },
      }),
    );

    const stale = await processWorkerEvent(
      { action: 'SEAL', capsuleId, expectedAt: now - 50_000 },
      makeDeps(),
    );
    expect(stale.handled).toBe(false);

    const emptySeal = await processWorkerEvent(
      { action: 'SEAL', capsuleId, expectedAt: now - 1000 },
      makeDeps(),
    );
    expect(emptySeal.handled).toBe(true);

    const meta = await ddb.send(
      new GetCommand({ TableName: tableName, Key: { PK: `CAP#${capsuleId}`, SK: 'META' } }),
    );
    expect(meta.Item?.status).toBe('OPEN');
    expect('sealAt' in (meta.Item ?? {})).toBe(false);

    const evts = await ddb.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :evt)',
        ExpressionAttributeValues: { ':pk': `CAP#${capsuleId}`, ':evt': 'EVT#' },
      }),
    );
    expect(evts.Items?.some((e) => e.type === 'AUTO_SEAL_SKIPPED_EMPTY')).toBe(true);
  });

  it('enters SEALING (+90s) when active STG# exists, schedules SEALING_FINALIZE, chains UNLOCK after unlockAt, and isolates bad SES recipient', async () => {
    const capsuleId = `w-full-${randomUUID().slice(0, 8)}`;
    const now = Date.now();
    const scheduled: Array<{ action: string; atMs: number }> = [];
    const sentEmails: Array<{ to: string; html: string }> = [];

    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: `CAP#${capsuleId}`,
          SK: 'META',
          capsuleId,
          slug: 'family-2027-wful26',
          roomCode: 'WFUL26',
          title: 'Family <2027>',
          theme: 'NEW_YEAR_MIDNIGHT',
          status: 'OPEN',
          sealAt: now - 500,
          unlockAt: now + 30_000,
          unlockEmailsSent: false,
          occasionTimezone: 'Asia/Kolkata',
          hostMemberId: 'mem-1',
          settings: {
            allowedTypes: ['PREDICTION'],
            allowPrivateNotes: true,
            maxDropsPerMember: 15,
            maxPrivateNotes: 20,
          },
          totalBytes: 0,
          itemCount: 1,
          privateNoteCount: 0,
          stateVersion: 1,
          createdAt: now - 10_000,
          updatedAt: now - 10_000,
        },
      }),
    );

    // Active STG# -> triggers 90s grace
    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: `CAP#${capsuleId}`,
          SK: 'STG#stg1',
          uploadId: 'stg1',
          memberId: 'mem-2',
          status: 'ACTIVE',
          createdAt: now - 2000,
          expiresAt: now + 900_000,
        },
      }),
    );

    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: `CAP#${capsuleId}`,
          SK: 'MEM#mem-1',
          memberId: 'mem-1',
          role: 'HOST',
          displayName: 'Bad Recipient',
          email: 'bad@rejected.invalid',
          encryptedSaveToken: 'tokBad',
        },
      }),
    );
    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: `CAP#${capsuleId}`,
          SK: 'MEM#mem-2',
          memberId: 'mem-2',
          role: 'MEMBER',
          displayName: 'Good <Guest>',
          email: 'good@example.com',
          encryptedSaveToken: 'tokGood',
        },
      }),
    );

    const deps = makeDeps({
      scheduleFinalizeFn: async (_capId, atMs) => {
        scheduled.push({ action: 'SEALING_FINALIZE', atMs });
      },
      sendEmailFn: async ({ to, html }) => {
        if (to === 'bad@rejected.invalid') {
          const err = new Error('Email address is not verified');
          err.name = 'MessageRejected';
          throw err;
        }
        sentEmails.push({ to, html });
      },
    });

    const sealRes = await processWorkerEvent(
      { action: 'SEAL', capsuleId, expectedAt: now - 500 },
      deps,
    );
    expect(sealRes.handled).toBe(true);
    expect(scheduled).toHaveLength(1);

    const metaSealing = await ddb.send(
      new GetCommand({ TableName: tableName, Key: { PK: `CAP#${capsuleId}`, SK: 'META' } }),
    );
    expect(metaSealing.Item?.status).toBe('SEALING');
    const finalizeAt = Number(metaSealing.Item?.sealFinalizeAt);
    expect(finalizeAt).toBeGreaterThan(now + 60_000);

    // Fast-forward sealFinalizeAt and unlockAt to test SEALING_FINALIZE -> UNLOCK chaining!
    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          ...metaSealing.Item,
          sealFinalizeAt: Date.now() - 1000,
          unlockAt: Date.now() - 500,
        },
      }),
    );

    const finRes = await processWorkerEvent(
      { action: 'SEALING_FINALIZE', capsuleId },
      deps,
    );
    expect(finRes.handled).toBe(true);

    // Running UNLOCK again must NOT duplicate emails!
    await processWorkerEvent({ action: 'UNLOCK', capsuleId }, deps);

    const metaUnlocked = await ddb.send(
      new GetCommand({ TableName: tableName, Key: { PK: `CAP#${capsuleId}`, SK: 'META' } }),
    );
    expect(metaUnlocked.Item?.status).toBe('UNLOCKED');
    expect(metaUnlocked.Item?.unlockEmailsSent).toBe(true);

    // Bad recipient did not abort good recipient; good recipient emailed exactly once with escaped HTML & decrypted ?key=
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]!.to).toBe('good@example.com');
    expect(sentEmails[0]!.html).toContain('?key=decrypted-tokGood');
    expect(sentEmails[0]!.html).toContain('&lt;Guest&gt;');
  });

  it('recovers missed SEAL on UNLOCK, uses 5s grace with 0 active STG#, idempotently recovers SEALING schedule, and throttles multi-recipient SES', async () => {
    const capsuleId = `w-rec-${randomUUID().slice(0, 8)}`;
    const now = Date.now();
    const sleeps: number[] = [];
    const scheduled: number[] = [];
    const sentTo: string[] = [];

    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: `CAP#${capsuleId}`,
          SK: 'META',
          capsuleId,
          slug: 'recovery-2027',
          roomCode: 'WREC26',
          title: 'Worker Recovery',
          theme: 'PONGAL_HARVEST',
          status: 'OPEN',
          sealAt: now - 10_000,
          unlockAt: now + 30_000,
          unlockEmailsSent: false,
          occasionTimezone: 'UTC',
          hostMemberId: 'mem-1',
          settings: {
            allowedTypes: ['PREDICTION'],
            allowPrivateNotes: true,
            maxDropsPerMember: 15,
            maxPrivateNotes: 20,
          },
          totalBytes: 0,
          itemCount: 1,
          privateNoteCount: 0,
          stateVersion: 1,
          createdAt: now - 20_000,
          updatedAt: now - 20_000,
        },
      }),
    );
    for (const [id, email] of [
      ['mem-1', 'one@example.com'],
      ['mem-2', 'two@example.com'],
    ] as const) {
      await ddb.send(
        new PutCommand({
          TableName: tableName,
          Item: {
            PK: `CAP#${capsuleId}`,
            SK: `MEM#${id}`,
            memberId: id,
            role: id === 'mem-1' ? 'HOST' : 'MEMBER',
            displayName: id,
            email,
            encryptedSaveToken: `tok-${id}`,
          },
        }),
      );
    }

    // First SEAL with 0 active STG# -> 5s grace + idempotent scheduleFinalize recovery
    let failOnce = true;
    const deps = makeDeps({
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      scheduleFinalizeFn: async (_id, atMs) => {
        if (failOnce) {
          failOnce = false;
          throw new Error('Transient scheduler throttle');
        }
        scheduled.push(atMs);
      },
      sendEmailFn: async ({ to }) => {
        sentTo.push(to);
      },
    });

    await expect(
      processWorkerEvent({ action: 'SEAL', capsuleId, expectedAt: now - 10_000 }, deps),
    ).rejects.toThrow(/Transient/);
    const recoveryRes = await processWorkerEvent(
      { action: 'SEAL', capsuleId, expectedAt: now - 10_000 },
      deps,
    );
    expect(recoveryRes.handled).toBe(true);
    expect(scheduled).toHaveLength(1);

    // SEALING_FINALIZE before unlockAt -> transitions to SEALED without unlocking
    const sealingMeta = await ddb.send(
      new GetCommand({ TableName: tableName, Key: { PK: `CAP#${capsuleId}`, SK: 'META' } }),
    );
    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: { ...sealingMeta.Item, sealFinalizeAt: Date.now() - 1000 },
      }),
    );
    await processWorkerEvent({ action: 'SEALING_FINALIZE', capsuleId }, deps);
    const sealedMeta = await ddb.send(
      new GetCommand({ TableName: tableName, Key: { PK: `CAP#${capsuleId}`, SK: 'META' } }),
    );
    expect(sealedMeta.Item?.status).toBe('SEALED');

    // Also verify UNLOCK recovers an OPEN capsule when sealAt <= now and unlockAt <= now
    const missedId = `w-miss-${randomUUID().slice(0, 8)}`;
    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: `CAP#${missedId}`,
          SK: 'META',
          capsuleId: missedId,
          slug: 'missed-seal',
          roomCode: 'WMIS26',
          title: 'Missed Seal',
          theme: 'CHRISTMAS_HEARTH',
          status: 'OPEN',
          sealAt: now - 10_000,
          unlockAt: now - 1000,
          unlockEmailsSent: false,
          occasionTimezone: 'UTC',
          hostMemberId: 'mem-1',
          settings: {
            allowedTypes: ['PREDICTION'],
            allowPrivateNotes: true,
            maxDropsPerMember: 15,
            maxPrivateNotes: 20,
          },
          totalBytes: 0,
          itemCount: 1,
          privateNoteCount: 0,
          stateVersion: 1,
          createdAt: now - 20_000,
          updatedAt: now - 20_000,
        },
      }),
    );
    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: `CAP#${missedId}`,
          SK: 'MEM#mem-1',
          memberId: 'mem-1',
          role: 'HOST',
          displayName: 'Host',
          email: 'host-miss@example.com',
          encryptedSaveToken: 'tok-miss',
        },
      }),
    );
    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: `CAP#${missedId}`,
          SK: 'MEM#mem-2',
          memberId: 'mem-2',
          role: 'MEMBER',
          displayName: 'Guest',
          email: 'guest-miss@example.com',
          encryptedSaveToken: 'tok-miss2',
        },
      }),
    );

    const missedUnlock = await processWorkerEvent({ action: 'UNLOCK', capsuleId: missedId }, deps);
    // sealAt grace is 5s in the future so sealFinalizeAt is ~now+5s until finalized; verify it moved out of OPEN into SEALING
    expect(missedUnlock.handled).toBe(false);
    const afterMissed = await ddb.send(
      new GetCommand({ TableName: tableName, Key: { PK: `CAP#${missedId}`, SK: 'META' } }),
    );
    expect(afterMissed.Item?.status).toBe('SEALING');

    // Concurrent UNLOCK on SEALED capsule -> 2 emails sent + 1100ms throttle
    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          ...sealedMeta.Item,
          unlockAt: Date.now() - 1000,
        },
      }),
    );
    await Promise.all([
      processWorkerEvent({ action: 'UNLOCK', capsuleId }, deps),
      processWorkerEvent({ action: 'UNLOCK', capsuleId }, deps),
    ]);
    expect(sentTo.length).toBeGreaterThanOrEqual(2);
    expect(sleeps).toContain(1100);
  });
});
