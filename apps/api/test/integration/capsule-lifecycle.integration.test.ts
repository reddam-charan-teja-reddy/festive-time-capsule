import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  CapsulePublicViewSchema,
  HealthResponseSchema,
  SampleCapsuleResponseSchema,
} from '@festive/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiAgent,
  createTestApp,
  minimalJpegBytes,
  mutateHeaders,
  nextTestIp,
  putToPresignedUrl,
  readHeaders,
  type TestAppContext,
} from '../helpers/test-app.js';

describe('Capsule Lifecycle, State Machine, Worker & SSE Integration', () => {
  const ip_20 = nextTestIp();
  const ip_21 = nextTestIp();
  const ip_22 = nextTestIp();
  const ip_25 = nextTestIp();
  const ip_26 = nextTestIp();
  let ctx: TestAppContext;
  let ddb: DynamoDBDocumentClient;
  const tableName = process.env.TABLE_NAME ?? 'FestiveCapsulesTable';

  beforeAll(async () => {
    ctx = await createTestApp();
    ddb = DynamoDBDocumentClient.from(
      new DynamoDBClient({
        region: 'ap-southeast-2',
        endpoint: process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000',
        credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
      }),
    );
  });

  afterAll(async () => {
    await ctx.close();
    ddb.destroy();
  });

  it('serves GET /api/health with DDB and S3 ok', async () => {
    const res = await apiAgent(ctx.app).get('/api/health').expect(200);
    expect(HealthResponseSchema.parse(res.body)).toMatchObject({
      ok: true,
      deps: { ddb: 'ok', s3: 'ok' },
    });
  });

  it('rejects invalid create timestamps (<55s unlock lead, sealAt <= now, sealAt >= unlockAt)', async () => {
    const now = Date.now();
    const base = {
      title: 'Invalid Time Test',
      theme: 'NEW_YEAR_MIDNIGHT',
      unlockAt: now + 120_000,
      occasionTimezone: 'Asia/Kolkata',
      allowedTypes: ['PREDICTION'],
      allowPrivateNotes: true,
      maxDropsPerMember: 15,
      hostDisplayName: 'Host',
      hostPin: '1234',
      hostAnswerQuestion: 'Pet?',
      hostAnswerPhrase: 'Bruno',
    };

    const testIp = nextTestIp();
    const r1 = await apiAgent(ctx.app)
      .post('/api/capsules')
      .set(mutateHeaders(testIp))
      .send({ ...base, unlockAt: now + 30_000 })
      .expect(400);
    expect(r1.body.code).toBe('VALIDATION_ERROR');

    const r2 = await apiAgent(ctx.app)
      .post('/api/capsules')
      .set(mutateHeaders(testIp))
      .send({ ...base, sealAt: now - 1000 })
      .expect(400);
    expect(r2.body.code).toBe('VALIDATION_ERROR');

    const r3 = await apiAgent(ctx.app)
      .post('/api/capsules')
      .set(mutateHeaders(testIp))
      .send({ ...base, sealAt: base.unlockAt })
      .expect(400);
    expect(r3.body.code).toBe('VALIDATION_ERROR');
  });

  it('handles atomic creation, passcode clearance, extend-seal, empty-seal block, active-upload grace, lazy/worker transitions & SSE replay', async () => {
    const host = apiAgent(ctx.app);
    const visitor = apiAgent(ctx.app);
    const guest = apiAgent(ctx.app);
    const now = Date.now();

    const createRes = await host
      .post('/api/capsules')
      .set(mutateHeaders(ip_20))
      .send({
        title: 'Sharma Reunion 2027',
        theme: 'CHRISTMAS_HEARTH',
        sealAt: now + 180_000,
        unlockAt: now + 300_000,
        occasionTimezone: 'Asia/Kolkata',
        allowedTypes: ['VOICE', 'PHOTO_SET', 'PREDICTION'],
        allowPrivateNotes: true,
        maxDropsPerMember: 15,
        entryPasscode: 'winter27',
        hostDisplayName: 'Aarav',
        hostPin: '1234',
        hostAnswerQuestion: 'First pet?',
        hostAnswerPhrase: 'Bruno',
        hostEmail: 'aarav@example.com',
      })
      .expect(201);

    const { capsule, hostSecretLink } = createRes.body;
    expect(capsule.roomCode).toHaveLength(6);
    expect(hostSecretLink).toContain('?key=');

    // Resolve by slug and roomCode before passcode
    const resolveBefore = await visitor
      .get(`/api/capsules/resolve/${capsule.roomCode.toLowerCase()}`)
      .set(readHeaders(ip_21))
      .expect(200);
    expect(resolveBefore.body).toMatchObject({
      capsuleId: capsule.capsuleId,
      requiresPasscode: true,
      hasPasscodeClearance: false,
    });

    // Public GET blocked without passcode cookie
    const unauthGet = await visitor
      .get(`/api/capsules/${capsule.capsuleId}`)
      .set(readHeaders(ip_21))
      .expect(403);
    expect(unauthGet.body.code).toBe('PASSCODE_REQUIRED');

    // Verify passcode
    await visitor
      .post(`/api/capsules/${capsule.capsuleId}/verify-passcode`)
      .set(mutateHeaders(ip_21))
      .send({ entryPasscode: 'winter27' })
      .expect(200);

    const resolveAfter = await visitor
      .get(`/api/capsules/resolve/${capsule.slug}`)
      .set(readHeaders(ip_21))
      .expect(200);
    expect(resolveAfter.body.hasPasscodeClearance).toBe(true);

    const pubView = await visitor
      .get(`/api/capsules/${capsule.capsuleId}`)
      .set(readHeaders(ip_21))
      .expect(200);
    expect(() => CapsulePublicViewSchema.parse(pubView.body)).not.toThrow();

    // Guest verifies passcode and joins
    await guest
      .post(`/api/capsules/${capsule.capsuleId}/verify-passcode`)
      .set(mutateHeaders(ip_22))
      .send({ entryPasscode: 'winter27' })
      .expect(200);
    await guest
      .post(`/api/capsules/${capsule.capsuleId}/join`)
      .set(mutateHeaders(ip_22))
      .send({
        displayName: 'Priya',
        pin: '4321',
        answerQuestion: 'Street?',
        answerPhrase: 'Maple Drive',
      })
      .expect(201);

    // Guest starts an upload (STG# active, 0 committed items)
    const stgRes = await guest
      .post(`/api/capsules/${capsule.capsuleId}/uploads/presign`)
      .set(mutateHeaders(ip_22))
      .send({
        kind: 'ITEM',
        mediaCategory: 'PHOTO',
        mimeType: 'image/jpeg',
        sizeBytes: minimalJpegBytes().length,
      })
      .expect(201);
    const putRes = await putToPresignedUrl(stgRes.body.putUrl, minimalJpegBytes(), 'image/jpeg');
    expect(putRes.status).toBe(200);

    // Manual seal with 0 committed items must return 400 EMPTY_CAPSULE (even with active STG#)
    const emptySeal = await host
      .post(`/api/capsules/${capsule.capsuleId}/host/seal`)
      .set(mutateHeaders(ip_20))
      .send({})
      .expect(400);
    expect(emptySeal.body.code).toBe('EMPTY_CAPSULE');

    // Extend seal to null -> REMOVE sealAt in DDB (not SET sealAt = null)
    const extNull = await host
      .patch(`/api/capsules/${capsule.capsuleId}/host/extend-seal`)
      .set(mutateHeaders(ip_20))
      .send({ sealAt: null })
      .expect(200);
    expect(extNull.body.sealAt).toBeNull();
    const metaAfterNull = await ddb.send(
      new GetCommand({ TableName: tableName, Key: { PK: `CAP#${capsule.capsuleId}`, SK: 'META' } }),
    );
    expect('sealAt' in (metaAfterNull.Item ?? {})).toBe(false);

    // Extend seal back to future timestamp, then test stale worker SEAL no-op
    const oldSealAt = Date.now() + 90_000;
    await host
      .patch(`/api/capsules/${capsule.capsuleId}/host/extend-seal`)
      .set(mutateHeaders(ip_20))
      .send({ sealAt: oldSealAt })
      .expect(200);
    await host
      .patch(`/api/capsules/${capsule.capsuleId}/host/extend-seal`)
      .set(mutateHeaders(ip_20))
      .send({ sealAt: Date.now() + 180_000 })
      .expect(200);

    await host
      .post('/api/dev/trigger-worker')
      .set(mutateHeaders(ip_20))
      .send({ action: 'SEAL', capsuleId: capsule.capsuleId, expectedAt: oldSealAt })
      .expect(200);
    const afterStaleSeal = await visitor
      .get(`/api/capsules/${capsule.capsuleId}`)
      .set(readHeaders(ip_21))
      .expect(200);
    expect(afterStaleSeal.body.capsule.status).toBe('OPEN');

    // Parallel POST /items commits -> verify sequential EVT# with no gaps
    await Promise.all([
      host
        .post(`/api/capsules/${capsule.capsuleId}/items`)
        .set(mutateHeaders(ip_20))
        .send({ type: 'PREDICTION', text: 'Prediction 1' })
        .expect(201),
      host
        .post(`/api/capsules/${capsule.capsuleId}/items`)
        .set(mutateHeaders(ip_20))
        .send({ type: 'PREDICTION', text: 'Prediction 2' })
        .expect(201),
      host
        .post(`/api/capsules/${capsule.capsuleId}/items`)
        .set(mutateHeaders(ip_20))
        .send({ type: 'PREDICTION', text: 'Prediction 3' })
        .expect(201),
    ]);

    const evtsRes = await ddb.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :evt)',
        ExpressionAttributeValues: { ':pk': `CAP#${capsule.capsuleId}`, ':evt': 'EVT#' },
      }),
    );
    const seqs = (evtsRes.Items ?? []).map((e) => Number(e.seq));
    for (let i = 1; i < seqs.length; i += 1) {
      expect(seqs[i]).toBe((seqs[i - 1] ?? 0) + 1);
    }

    // Manual seal while guest has active STG# without confirmGrace -> 409 ACTIVE_UPLOADS_IN_PROGRESS
    const sealWarn = await host
      .post(`/api/capsules/${capsule.capsuleId}/host/seal`)
      .set(mutateHeaders(ip_20))
      .send({})
      .expect(409);
    expect(sealWarn.body.code).toBe('ACTIVE_UPLOADS_IN_PROGRESS');
    expect(sealWarn.body.details?.activeUploaders).toContain('Priya');

    // Manual seal with confirmGrace: true -> enters SEALING (+90s)
    const sealingRes = await host
      .post(`/api/capsules/${capsule.capsuleId}/host/seal`)
      .set(mutateHeaders(ip_20))
      .send({ confirmGrace: true })
      .expect(200);
    expect(sealingRes.body.status).toBe('SEALING');

    // During SEALING: new presign, text-only item, and extend-seal are blocked
    await guest
      .post(`/api/capsules/${capsule.capsuleId}/uploads/presign`)
      .set(mutateHeaders(ip_22))
      .send({
        kind: 'ITEM',
        mediaCategory: 'PHOTO',
        mimeType: 'image/jpeg',
        sizeBytes: 128,
      })
      .expect(409);
    await guest
      .post(`/api/capsules/${capsule.capsuleId}/items`)
      .set(mutateHeaders(ip_22))
      .send({ type: 'PREDICTION', text: 'Should fail during sealing' })
      .expect(409);
    await host
      .patch(`/api/capsules/${capsule.capsuleId}/host/extend-seal`)
      .set(mutateHeaders(ip_20))
      .send({ sealAt: null })
      .expect(409);

    // Pre-existing STG# from guest CAN commit during grace, and finishing the last STG# transitions to SEALED!
    await guest
      .post(`/api/capsules/${capsule.capsuleId}/items`)
      .set(mutateHeaders(ip_22))
      .send({ type: 'PHOTO_SET', uploadIds: [stgRes.body.uploadId] })
      .expect(201);

    const afterGraceCommit = await visitor
      .get(`/api/capsules/${capsule.capsuleId}`)
      .set(readHeaders(ip_21))
      .expect(200);
    expect(afterGraceCommit.body.capsule.status).toBe('SEALED');

    // Fast-forward unlockAt in DDB Local and test simultaneous lazy-unseal + Worker UNLOCK
    await ddb.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { PK: `CAP#${capsule.capsuleId}`, SK: 'META' },
        UpdateExpression: 'SET unlockAt = :past',
        ExpressionAttributeValues: { ':past': Date.now() - 1000 },
      }),
    );

    const [lazyRes, workerRes] = await Promise.all([
      visitor.get(`/api/capsules/${capsule.capsuleId}`).set(readHeaders(ip_21)),
      host
        .post('/api/dev/trigger-worker')
        .set(mutateHeaders(ip_20))
        .send({ action: 'UNLOCK', capsuleId: capsule.capsuleId }),
    ]);
    expect(lazyRes.status).toBe(200);
    expect(lazyRes.body.capsule.status).toBe('UNLOCKED');
    expect(workerRes.status).toBe(200);

    // Exactly one CAPSULE_UNLOCKED event & one outbox email to aarav@example.com
    const evtsAfterUnlock = await ddb.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :evt)',
        ExpressionAttributeValues: { ':pk': `CAP#${capsule.capsuleId}`, ':evt': 'EVT#' },
      }),
    );
    const unlockedEvents = (evtsAfterUnlock.Items ?? []).filter(
      (e) => e.type === 'CAPSULE_UNLOCKED',
    );
    expect(unlockedEvents).toHaveLength(1);

    const outboxRes = await host.get('/api/dev/outbox').expect(200);
    const hostEmails = (outboxRes.body.messages as Array<{ to: string; html: string }>).filter(
      (m) => m.to === 'aarav@example.com',
    );
    expect(hostEmails).toHaveLength(1);
    expect(hostEmails[0]?.html).toContain('?key=');
  });

  it('auto-seal Worker on empty capsule removes sealAt and emits AUTO_SEAL_SKIPPED_EMPTY', async () => {
    const host = apiAgent(ctx.app);
    const now = Date.now();
    const createRes = await host
      .post('/api/capsules')
      .set(mutateHeaders(ip_25))
      .send({
        title: 'Empty Auto-Seal Capsule',
        theme: 'LOHRI_BONFIRE',
        sealAt: now + 60_000,
        unlockAt: now + 120_000,
        occasionTimezone: 'Asia/Kolkata',
        allowedTypes: ['PREDICTION'],
        allowPrivateNotes: false,
        maxDropsPerMember: 15,
        hostDisplayName: 'Host',
        hostPin: '1234',
        hostAnswerQuestion: 'City?',
        hostAnswerPhrase: 'Delhi',
      })
      .expect(201);

    const { capsule, hostSecretLink } = createRes.body;
    // Fast-forward sealAt to now - 500ms in DDB so Worker SEAL triggers
    const pastSealAt = Date.now() - 500;
    await ddb.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { PK: `CAP#${capsule.capsuleId}`, SK: 'META' },
        UpdateExpression: 'SET sealAt = :past',
        ExpressionAttributeValues: { ':past': pastSealAt },
      }),
    );

    await host
      .post('/api/dev/trigger-worker')
      .set(mutateHeaders(ip_25))
      .send({ action: 'SEAL', capsuleId: capsule.capsuleId, expectedAt: pastSealAt })
      .expect(200);

    const meta = await ddb.send(
      new GetCommand({ TableName: tableName, Key: { PK: `CAP#${capsule.capsuleId}`, SK: 'META' } }),
    );
    expect(meta.Item?.status).toBe('OPEN');
    expect('sealAt' in (meta.Item ?? {})).toBe(false);

    const evts = await ddb.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :evt)',
        ExpressionAttributeValues: { ':pk': `CAP#${capsule.capsuleId}`, ':evt': 'EVT#' },
      }),
    );
    expect((evts.Items ?? []).some((e) => e.type === 'AUTO_SEAL_SKIPPED_EMPTY')).toBe(true);
  });

  it('replays missed SSE events via Last-Event-ID and falls back to SYNC_SNAPSHOT if EVT# missing', async () => {
    const host = apiAgent(ctx.app);
    const now = Date.now();
    const createRes = await host
      .post('/api/capsules')
      .set(mutateHeaders(ip_26))
      .send({
        title: 'SSE Replay Test',
        theme: 'PONGAL_HARVEST',
        unlockAt: now + 120_000,
        occasionTimezone: 'Asia/Kolkata',
        allowedTypes: ['PREDICTION'],
        allowPrivateNotes: true,
        maxDropsPerMember: 15,
        hostDisplayName: 'Host',
        hostPin: '1234',
        hostAnswerQuestion: 'Pet?',
        hostAnswerPhrase: 'Bruno',
      })
      .expect(201);

    const { capsule, hostSecretLink } = createRes.body;
    await host
      .post(`/api/capsules/${capsule.capsuleId}/items`)
      .set(mutateHeaders(ip_26))
      .send({ type: 'PREDICTION', text: 'First item' })
      .expect(201);

    // Rotate personal save link: old ?key= fails with 401, new link claims cleanly
    const hostRotateRes = await host
      .post(`/api/capsules/${capsule.capsuleId}/rotate-token`)
      .set(mutateHeaders(ip_26))
      .expect(200);
    const oldToken = hostSecretLink.split('?key=')[1]!;
    const rotatedToken = (hostRotateRes.body.personalSaveLink as string).split('?key=')[1]!;
    await apiAgent(ctx.app)
      .post('/api/auth/claim-token')
      .set(mutateHeaders(ip_26))
      .send({ token: oldToken })
      .expect(401);
    await apiAgent(ctx.app)
      .post('/api/auth/claim-token')
      .set(mutateHeaders(ip_26))
      .send({ token: rotatedToken })
      .expect(200);

    const server = ctx.app.getHttpServer();
    if (!server.listening) {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    }
    const addr = server.address() as { port: number };
    const sseClientIp = nextTestIp();
    const ac = new AbortController();
    const sseRes = await fetch(
      `http://127.0.0.1:${addr.port}/api/capsules/${capsule.capsuleId}/events?sinceVersion=1`,
      {
        headers: {
          'Last-Event-ID': '1',
          'CloudFront-Viewer-Address': `${sseClientIp}:54321`,
        },
        signal: ac.signal,
      },
    );
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get('content-type')).toContain('text/event-stream');

    const reader = sseRes.body!.getReader();
    let chunkText = '';
    try {
      while (!chunkText.includes('ITEM_ADDED')) {
        const { value, done } = await reader.read();
        if (done) break;
        chunkText += Buffer.from(value).toString('utf8');
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      ac.abort();
    }
    expect(chunkText).toContain('retry: 1000');
    expect(chunkText).toContain('event: ITEM_ADDED');

    // Delete EVT#000000000002 to simulate TTL expiry / gap -> fresh connection with sinceVersion=1 must emit SYNC_SNAPSHOT
    await ddb.send(
      new DeleteCommand({
        TableName: tableName,
        Key: { PK: `CAP#${capsule.capsuleId}`, SK: 'EVT#000000000002' },
      }),
    );
    const snapAc = new AbortController();
    const snapRes = await fetch(
      `http://127.0.0.1:${addr.port}/api/capsules/${capsule.capsuleId}/events?sinceVersion=1`,
      {
        headers: {
          'Last-Event-ID': '1',
          'CloudFront-Viewer-Address': `${sseClientIp}:54321`,
        },
        signal: snapAc.signal,
      },
    );
    expect(snapRes.status).toBe(200);
    const snapReader = snapRes.body!.getReader();
    let snapText = '';
    try {
      while (!snapText.includes('SYNC_SNAPSHOT')) {
        const { value, done } = await snapReader.read();
        if (done) break;
        snapText += Buffer.from(value).toString('utf8');
      }
    } finally {
      await snapReader.cancel().catch(() => undefined);
      snapAc.abort();
    }
    expect(snapText).toContain('event: SYNC_SNAPSHOT');

    // Sample capsule endpoint returns schema-valid preview when seeded
    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: 'CAP#sample-winter-hearth-2026',
          SK: 'META',
          capsuleId: 'sample-winter-hearth-2026',
          slug: 'sample-winter-hearth-2026',
          roomCode: 'SMPL26',
          title: 'Winter Hearth 2025 → 2026 Reunion',
          theme: 'CHRISTMAS_HEARTH',
          status: 'UNLOCKED',
          unlockAt: now - 10_000,
          unlockedAt: now - 10_000,
          unlockEmailsSent: true,
          occasionTimezone: 'Australia/Sydney',
          hostMemberId: 'mem-sample-host',
          settings: {
            allowedTypes: ['PHOTO_SET', 'VOICE', 'PREDICTION'],
            allowPrivateNotes: true,
            maxDropsPerMember: 15,
            maxPrivateNotes: 20,
          },
          totalBytes: 0,
          itemCount: 0,
          privateNoteCount: 0,
          stateVersion: 1,
          isSample: true,
          createdAt: now - 20_000,
          updatedAt: now - 10_000,
        },
      }),
    );
    const sampleRes = await apiAgent(ctx.app)
      .get('/api/demo/sample-capsule')
      .set(readHeaders(sseClientIp))
      .expect(200);
    expect(() => SampleCapsuleResponseSchema.parse(sampleRes.body)).not.toThrow();

    // Enforce max 10 concurrent active SSE streams per IP (11th returns 429)
    const sseIp = nextTestIp();
    const openControllers: AbortController[] = [];
    const readers: Array<ReadableStreamDefaultReader<Uint8Array>> = [];
    try {
      for (let i = 0; i < 10; i += 1) {
        const c = new AbortController();
        openControllers.push(c);
        const r = await fetch(
          `http://127.0.0.1:${addr.port}/api/capsules/${capsule.capsuleId}/events`,
          {
            headers: { 'CloudFront-Viewer-Address': `${sseIp}:54321` },
            signal: c.signal,
          },
        );
        expect(r.status).toBe(200);
        const rdr = r.body!.getReader();
        readers.push(rdr);
        await rdr.read();
      }
      const eleventh = await fetch(
        `http://127.0.0.1:${addr.port}/api/capsules/${capsule.capsuleId}/events`,
        {
          headers: { 'CloudFront-Viewer-Address': `${sseIp}:54321` },
        },
      );
      expect(eleventh.status).toBe(429);
    } finally {
      await Promise.allSettled(readers.map((rdr) => rdr.cancel()));
      for (const c of openControllers) c.abort();
    }
  });
});
