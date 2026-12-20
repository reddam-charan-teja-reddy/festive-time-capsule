import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { CapsulePublicViewSchema, MeResponseSchema } from '@festive/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiAgent,
  createTestApp,
  mutateHeaders,
  nextTestIp,
  putToPresignedUrl,
  readHeaders,
  TEST_ORIGIN,
  type TestAppContext,
} from '../helpers/test-app.js';

const FORBIDDEN_SECRET_KEYS = new Set([
  'pinHash',
  'answerHash',
  'answerQuestion',
  'tokenHash',
  'encryptedSaveToken',
  'email',
  'failedPinAttempts',
  'failedAnswerAttempts',
  'entryPasscodeHash',
]);

const FORBIDDEN_PUBLIC_KEYS = new Set([
  ...FORBIDDEN_SECRET_KEYS,
  'privateNoteCount',
]);

function assertNoForbiddenKeys(
  obj: unknown,
  forbiddenSet: Set<string> = FORBIDDEN_PUBLIC_KEYS,
): void {
  if (!obj || typeof obj !== 'object') return;
  if (Array.isArray(obj)) {
    for (const entry of obj) assertNoForbiddenKeys(entry, forbiddenSet);
    return;
  }
  for (const [key, val] of Object.entries(obj as Record<string, unknown>)) {
    if (forbiddenSet.has(key)) {
      throw new Error(`Forbidden secret key leaked in response: ${key}`);
    }
    assertNoForbiddenKeys(val, forbiddenSet);
  }
}

describe('Level 3 Harsh Security, Lockout, CSRF & Redaction Audit', () => {
  const ip_40 = nextTestIp();
  const ip_41 = nextTestIp();
  const ip_42 = nextTestIp();
  const ip_43 = nextTestIp();
  const ip_44 = nextTestIp();
  const ip_45 = nextTestIp();
  const ip_46 = nextTestIp();
  const ip_50 = nextTestIp();
  const ip_51 = nextTestIp();
  const ip_52 = nextTestIp();
  const ip_53 = nextTestIp();
  const ip_54 = nextTestIp();
  let ctx: TestAppContext;
  let ddb: DynamoDBDocumentClient;
  let s3: S3Client;
  const tableName = process.env.TABLE_NAME ?? 'FestiveCapsulesTable';
  const mediaBucket = process.env.MEDIA_BUCKET ?? 'festive-capsule-media-local';

  beforeAll(async () => {
    ctx = await createTestApp();
    ddb = DynamoDBDocumentClient.from(
      new DynamoDBClient({
        region: 'ap-southeast-2',
        endpoint: process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000',
        credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
      }),
    );
    s3 = new S3Client({
      region: 'ap-southeast-2',
      endpoint: process.env.S3_ENDPOINT ?? 'http://localhost:4566',
      forcePathStyle: true,
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    });
  });

  afterAll(async () => {
    await ctx.close();
    ddb.destroy();
    s3.destroy();
  });

  it('rejects CSRF missing X-Capsule-Client or foreign Origin and unknown DTO fields', async () => {
    const agent = apiAgent(ctx.app);
    const csrfIp = nextTestIp();
    // Missing X-Capsule-Client
    await agent
      .post('/api/auth/claim-token')
      .set({ Origin: TEST_ORIGIN, 'CloudFront-Viewer-Address': `${csrfIp}:1234` })
      .send({ token: 'abcdefghijklmnopqrstuvwxyz123456' })
      .expect(403);

    // Foreign Origin on POST and PATCH/DELETE
    await agent
      .post('/api/auth/claim-token')
      .set({
        'X-Capsule-Client': '1',
        Origin: 'https://evil.example.com',
        'CloudFront-Viewer-Address': `${csrfIp}:1234`,
      })
      .send({ token: 'abcdefghijklmnopqrstuvwxyz123456' })
      .expect(403);
    await agent
      .delete('/api/capsules/cap1/items/item1')
      .set({
        Origin: 'https://evil.example.com',
        'CloudFront-Viewer-Address': `${csrfIp}:1234`,
      })
      .expect(403);

    // Missing Origin + malformed Referer must also be rejected (403)
    await agent
      .post('/api/auth/claim-token')
      .set({
        'X-Capsule-Client': '1',
        Referer: 'not-a-valid-url',
        'CloudFront-Viewer-Address': `${csrfIp}:1234`,
      })
      .send({ token: 'abcdefghijklmnopqrstuvwxyz123456' })
      .expect(403);

    // Unknown DTO field
    await agent
      .post('/api/auth/claim-token')
      .set(mutateHeaders(ip_40))
      .send({ token: 'abcdefghijklmnopqrstuvwxyz123456', extraField: 'nope' })
      .expect(400);
  });

  it('enforces 5-attempt 15m lockouts on Member PIN, Host PIN, Answer Phrase, and Entry Passcode, and clears PIN lock on Answer reset', async () => {
    const host = apiAgent(ctx.app);
    const createRes = await host
      .post('/api/capsules')
      .set(mutateHeaders(ip_41))
      .send({
        title: 'Lockout Audit Capsule',
        theme: 'NEW_YEAR_MIDNIGHT',
        unlockAt: Date.now() + 120_000,
        occasionTimezone: 'Asia/Kolkata',
        allowedTypes: ['PREDICTION'],
        allowPrivateNotes: true,
        maxDropsPerMember: 15,
        entryPasscode: 'pass2027',
        hostDisplayName: 'Host',
        hostPin: '9999',
        hostAnswerQuestion: 'Pet?',
        hostAnswerPhrase: 'Snowy',
      })
      .expect(201);
    const { capsule } = createRes.body;

    // Passcode 5-attempt lockout on IP 203.0.113.42
    const passVisitor = apiAgent(ctx.app);
    for (let i = 0; i < 5; i += 1) {
      await passVisitor
        .post(`/api/capsules/${capsule.capsuleId}/verify-passcode`)
        .set(mutateHeaders(ip_42))
        .send({ entryPasscode: 'wrongpass' })
        .expect(401);
    }
    // Attempt 6 with VALID passcode still returns 429 PASSCODE_LOCKED
    const passLocked = await passVisitor
      .post(`/api/capsules/${capsule.capsuleId}/verify-passcode`)
      .set(mutateHeaders(ip_42))
      .send({ entryPasscode: 'pass2027' })
      .expect(429);
    expect(passLocked.body.code).toBe('PASSCODE_LOCKED');

    // Member A & Member B join from clean IP
    const mA = apiAgent(ctx.app);
    const mB = apiAgent(ctx.app);
    await mA
      .post(`/api/capsules/${capsule.capsuleId}/verify-passcode`)
      .set(mutateHeaders(ip_43))
      .send({ entryPasscode: 'pass2027' })
      .expect(200);
    await mB
      .post(`/api/capsules/${capsule.capsuleId}/verify-passcode`)
      .set(mutateHeaders(ip_44))
      .send({ entryPasscode: 'pass2027' })
      .expect(200);

    const joinA = await mA
      .post(`/api/capsules/${capsule.capsuleId}/join`)
      .set(mutateHeaders(ip_43))
      .send({
        displayName: 'Member A',
        pin: '1111',
        answerQuestion: 'Color?',
        answerPhrase: 'Teal Blue',
      })
      .expect(201);
    const joinB = await mB
      .post(`/api/capsules/${capsule.capsuleId}/join`)
      .set(mutateHeaders(ip_44))
      .send({
        displayName: 'Member B',
        pin: '2222',
        answerQuestion: 'Color?',
        answerPhrase: 'Crimson',
      })
      .expect(201);

    // 5 failed PIN attempts on Member A -> locks Member A on attempt 6 even with valid PIN
    const attacker = apiAgent(ctx.app);
    await attacker
      .post(`/api/capsules/${capsule.capsuleId}/verify-passcode`)
      .set(mutateHeaders(ip_45))
      .send({ entryPasscode: 'pass2027' })
      .expect(200);
    for (let i = 0; i < 5; i += 1) {
      await attacker
        .post(`/api/capsules/${capsule.capsuleId}/reclaim`)
        .set(mutateHeaders(ip_45))
        .send({ memberId: joinA.body.member.memberId, pin: '0000' })
        .expect(401);
    }
    const aLocked = await attacker
      .post(`/api/capsules/${capsule.capsuleId}/reclaim`)
      .set(mutateHeaders(ip_45))
      .send({ memberId: joinA.body.member.memberId, pin: '1111' })
      .expect(429);
    expect(aLocked.body.code).toBe('PIN_LOCKED');

    // Member B is NOT locked
    await attacker
      .post(`/api/capsules/${capsule.capsuleId}/reclaim`)
      .set(mutateHeaders(ip_45))
      .send({ memberId: joinB.body.member.memberId, pin: '2222' })
      .expect(200);

    // Answer Phrase reset on Member A clears PIN lockout!
    await attacker
      .post(`/api/capsules/${capsule.capsuleId}/reset-pin`)
      .set(mutateHeaders(ip_45))
      .send({
        memberId: joinA.body.member.memberId,
        answerPhrase: '  teal   BLUE  ',
        newPin: '7777',
      })
      .expect(200);
    await attacker
      .post(`/api/capsules/${capsule.capsuleId}/reclaim`)
      .set(mutateHeaders(ip_45))
      .send({ memberId: joinA.body.member.memberId, pin: '7777' })
      .expect(200);

    // 5 failed Answer Phrase attempts on Member B -> locks on attempt 6 even with valid answer
    for (let i = 0; i < 5; i += 1) {
      await attacker
        .post(`/api/capsules/${capsule.capsuleId}/reset-pin`)
        .set(mutateHeaders(ip_45))
        .send({ memberId: joinB.body.member.memberId, answerPhrase: 'wrong', newPin: '8888' })
        .expect(401);
    }
    const ansLocked = await attacker
      .post(`/api/capsules/${capsule.capsuleId}/reset-pin`)
      .set(mutateHeaders(ip_45))
      .send({ memberId: joinB.body.member.memberId, answerPhrase: 'Crimson', newPin: '8888' })
      .expect(429);
    expect(ansLocked.body.code).toBe('ANSWER_LOCKED');

    // Host PIN 5-attempt lockout
    const hostProbe = apiAgent(ctx.app);
    for (let i = 0; i < 5; i += 1) {
      await hostProbe
        .post(`/api/capsules/${capsule.capsuleId}/host/auth`)
        .set(mutateHeaders(ip_46))
        .send({ pin: '0000' })
        .expect(401);
    }
    const hostLocked = await hostProbe
      .post(`/api/capsules/${capsule.capsuleId}/host/auth`)
      .set(mutateHeaders(ip_46))
      .send({ pin: '9999' })
      .expect(429);
    expect(hostLocked.body.code).toBe('PIN_LOCKED');

    // Host Answer Phrase 5-attempt lockout
    const hostAnsIp = nextTestIp();
    for (let i = 0; i < 5; i += 1) {
      await hostProbe
        .post(`/api/capsules/${capsule.capsuleId}/host/reset-pin`)
        .set(mutateHeaders(hostAnsIp))
        .send({ answerPhrase: 'wrong answer', newPin: '4321' })
        .expect(401);
    }
    const hostAnsLocked = await hostProbe
      .post(`/api/capsules/${capsule.capsuleId}/host/reset-pin`)
      .set(mutateHeaders(hostAnsIp))
      .send({ answerPhrase: 'Snowy', newPin: '4321' })
      .expect(429);
    expect(hostAnsLocked.body.code).toBe('ANSWER_LOCKED');
  });

  it('catches spoofed SVG-as-JPEG magic bytes, enforces authorization & cross-capsule boundaries, redacts all responses & logs, and blocks sample mutations', async () => {
    const hostA = apiAgent(ctx.app);
    const guestA = apiAgent(ctx.app);
    const hostB = apiAgent(ctx.app);

    const capA = (
      await hostA
        .post('/api/capsules')
        .set(mutateHeaders(ip_50))
        .send({
          title: 'Capsule A',
          theme: 'CHRISTMAS_HEARTH',
          unlockAt: Date.now() + 120_000,
          occasionTimezone: 'Asia/Kolkata',
          allowedTypes: ['PHOTO_SET', 'PREDICTION'],
          allowPrivateNotes: true,
          maxDropsPerMember: 15,
          hostDisplayName: 'HostA',
          hostPin: '6543',
          hostAnswerQuestion: 'Pet?',
          hostAnswerPhrase: 'Rex',
          hostEmail: 'hosta@example.com',
        })
        .expect(201)
    ).body;

    const capB = (
      await hostB
        .post('/api/capsules')
        .set(mutateHeaders(ip_51))
        .send({
          title: 'Capsule B',
          theme: 'PONGAL_HARVEST',
          unlockAt: Date.now() + 120_000,
          occasionTimezone: 'Asia/Kolkata',
          allowedTypes: ['PREDICTION'],
          allowPrivateNotes: false,
          maxDropsPerMember: 15,
          hostDisplayName: 'HostB',
          hostPin: '3456',
          hostAnswerQuestion: 'Pet?',
          hostAnswerPhrase: 'Max',
        })
        .expect(201)
    ).body;

    await guestA
      .post(`/api/capsules/${capA.capsule.capsuleId}/join`)
      .set(mutateHeaders(ip_52))
      .send({
        displayName: 'GuestA',
        pin: '4444',
        answerQuestion: 'City?',
        answerPhrase: 'Mumbai',
      })
      .expect(201);

    // SVG uploaded under image/jpeg presign must fail magic-byte check & be deleted from staging/
    const svgBuf = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    const presign = await guestA
      .post(`/api/capsules/${capA.capsule.capsuleId}/uploads/presign`)
      .set(mutateHeaders(ip_52))
      .send({
        kind: 'ITEM',
        mediaCategory: 'PHOTO',
        mimeType: 'image/jpeg',
        sizeBytes: svgBuf.length,
      })
      .expect(201);
    await putToPresignedUrl(presign.body.putUrl, svgBuf, 'image/jpeg');

    const magicFail = await guestA
      .post(`/api/capsules/${capA.capsule.capsuleId}/items`)
      .set(mutateHeaders(ip_52))
      .send({ type: 'PHOTO_SET', uploadIds: [presign.body.uploadId] })
      .expect(400);
    expect(magicFail.body.code).toBe('MAGIC_BYTE_MISMATCH');
    await expect(
      s3.send(new HeadObjectCommand({ Bucket: mediaBucket, Key: presign.body.stagingKey })),
    ).rejects.toBeDefined();

    // Host A creates a secret prediction
    const hostItem = (
      await hostA
        .post(`/api/capsules/${capA.capsule.capsuleId}/items`)
        .set(mutateHeaders(ip_50))
        .send({ type: 'PREDICTION', text: 'Top secret prediction text' })
        .expect(201)
    ).body.item;

    // Authorization boundaries
    await guestA
      .post(`/api/capsules/${capA.capsule.capsuleId}/host/seal`)
      .set(mutateHeaders(ip_52))
      .send({})
      .expect(403);
    await guestA
      .delete(`/api/capsules/${capA.capsule.capsuleId}/items/${hostItem.itemId}`)
      .set(mutateHeaders(ip_52))
      .expect(403);
    // Capsule A cookie on Capsule B must fail
    await hostA
      .get(`/api/capsules/${capB.capsule.capsuleId}/me`)
      .set(readHeaders(ip_50))
      .expect(401);

    // Pre-unlock GET /reveal must fail with 403 CAPSULE_LOCKED
    const revealLocked = await hostA
      .get(`/api/capsules/${capA.capsule.capsuleId}/reveal`)
      .set(readHeaders(ip_50))
      .expect(403);
    expect(revealLocked.body.code).toBe('CAPSULE_LOCKED');

    // Public redaction audit across GET /capsules/:id and GET /me
    const pubA = await guestA
      .get(`/api/capsules/${capA.capsule.capsuleId}`)
      .set(readHeaders(ip_52))
      .expect(200);
    expect(() => CapsulePublicViewSchema.parse(pubA.body)).not.toThrow();
    assertNoForbiddenKeys(pubA.body);
    expect(JSON.stringify(pubA.body)).not.toContain('Top secret prediction text');

    const meA = await hostA
      .get(`/api/capsules/${capA.capsule.capsuleId}/me`)
      .set(readHeaders(ip_50))
      .expect(200);
    expect(() => MeResponseSchema.parse(meA.body)).not.toThrow();
    assertNoForbiddenKeys(meA.body, FORBIDDEN_SECRET_KEYS);

    // Sample read-only enforcement
    const sampleId = 'sample-festive-2026';
    await ddb.send(
      new PutCommand({
        TableName: tableName,
        Item: {
          PK: `CAP#${sampleId}`,
          SK: 'META',
          capsuleId: sampleId,
          slug: sampleId,
          roomCode: 'SAMP26',
          title: 'Sample Reunion',
          theme: 'CHRISTMAS_HEARTH',
          status: 'UNLOCKED',
          unlockAt: Date.now() - 10_000,
          unlockedAt: Date.now() - 10_000,
          unlockEmailsSent: true,
          occasionTimezone: 'Australia/Sydney',
          hostMemberId: 'mem-sample-host',
          settings: {
            allowedTypes: ['PHOTO_SET', 'PREDICTION'],
            allowPrivateNotes: true,
            maxDropsPerMember: 15,
          },
          totalBytes: 0,
          itemCount: 0,
          privateNoteCount: 0,
          stateVersion: 1,
          isSample: true,
          createdAt: Date.now() - 20_000,
          updatedAt: Date.now() - 10_000,
        },
      }),
    );

    const sampleJoin = await apiAgent(ctx.app)
      .post(`/api/capsules/${sampleId}/join`)
      .set(mutateHeaders(ip_53))
      .send({
        displayName: 'Intruder',
        pin: '1234',
        answerQuestion: 'Question?',
        answerPhrase: 'Ans',
      })
      .expect(403);
    expect(sampleJoin.body.code).toBe('SAMPLE_READ_ONLY');

    // Authorization checks: MEMBER cannot extend-seal; HOST cannot reclaim; reveal blocked before unlock; disabled privateNotes/types rejected
    await guestA
      .patch(`/api/capsules/${capA.capsule.capsuleId}/host/extend-seal`)
      .set(mutateHeaders(ip_52))
      .send({ sealAt: Date.now() + 60_000 })
      .expect(403);
    await hostA
      .post(`/api/capsules/${capA.capsule.capsuleId}/reclaim`)
      .set(mutateHeaders(ip_50))
      .send({ memberId: capA.member.memberId, pin: '6543' })
      .expect(403);
    await hostA
      .get(`/api/capsules/${capA.capsule.capsuleId}/reveal`)
      .set(readHeaders(ip_50))
      .expect(403);
    await hostB
      .post(`/api/capsules/${capB.capsule.capsuleId}/private-notes`)
      .set(mutateHeaders(ip_51))
      .send({
        recipientMemberIds: [capB.member.memberId],
        keepVisibleToSender: true,
        attachmentType: 'TEXT',
        text: 'Blocked note',
      })
      .expect(403);
    await hostB
      .post(`/api/capsules/${capB.capsule.capsuleId}/items`)
      .set(mutateHeaders(ip_51))
      .send({ type: 'VOICE', text: 'Disabled type' })
      .expect(400);

    // Logger redaction check: secret PINs, answer phrases, and ?key= query tokens never appear in logs
    const hostToken = capA.hostSecretLink.split('?key=')[1]!;
    await apiAgent(ctx.app)
      .get(`/api/health?key=${encodeURIComponent(hostToken)}`)
      .set(readHeaders(ip_54))
      .expect(200);
    await apiAgent(ctx.app)
      .post('/api/auth/claim-token')
      .set(mutateHeaders(ip_54))
      .send({ token: hostToken })
      .expect(200);

    const joinedLogs = ctx.capturedLogs.join('\n');
    expect(joinedLogs).toContain('[REDACTED]');
    expect(joinedLogs).not.toContain('6543');
    expect(joinedLogs).not.toContain(hostToken);
    expect(joinedLogs).not.toContain('Mumbai');
  });
});
