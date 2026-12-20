import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  apiAgent,
  createTestApp,
  minimalJpegBytes,
  minimalMp4Bytes,
  mutateHeaders,
  nextTestIp,
  putToPresignedUrl,
  readHeaders,
  type TestAppContext,
} from '../helpers/test-app.js';

describe('Uploads (Single + 5 MB Multipart), Items, Private Notes, Aliases & Voting', () => {
  const ip_30 = nextTestIp();
  const ip_31 = nextTestIp();
  const ip_32 = nextTestIp();
  const ip_33 = nextTestIp();
  const ip_34 = nextTestIp();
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

  it('enforces 2 GB quota reservation across parallel presigns and >3 active staging cap', async () => {
    const host = apiAgent(ctx.app);
    const createRes = await host
      .post('/api/capsules')
      .set(mutateHeaders(ip_30))
      .send({
        title: 'Quota Gate Capsule',
        theme: 'NEW_YEAR_MIDNIGHT',
        unlockAt: Date.now() + 120_000,
        occasionTimezone: 'Australia/Sydney',
        allowedTypes: ['VIDEO', 'PHOTO_SET'],
        allowPrivateNotes: true,
        maxDropsPerMember: 15,
        hostDisplayName: 'Host',
        hostPin: '1234',
        hostAnswerQuestion: 'Pet?',
        hostAnswerPhrase: 'Bruno',
      })
      .expect(201);
    const { capsule } = createRes.body;

    // Seed totalBytes near 2 GB minus 200 MB so two parallel 150 MB presigns collide cleanly
    await ddb.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { PK: `CAP#${capsule.capsuleId}`, SK: 'META' },
        UpdateExpression: 'SET totalBytes = :tb',
        ExpressionAttributeValues: { ':tb': 2 * 1024 * 1024 * 1024 - 200 * 1024 * 1024 },
      }),
    );

    const [p1, p2] = await Promise.all([
      host
        .post(`/api/capsules/${capsule.capsuleId}/uploads/presign`)
        .set(mutateHeaders(ip_30))
        .send({
          kind: 'ITEM',
          mediaCategory: 'VIDEO',
          mimeType: 'video/mp4',
          sizeBytes: 150 * 1024 * 1024,
        }),
      host
        .post(`/api/capsules/${capsule.capsuleId}/uploads/presign`)
        .set(mutateHeaders(ip_30))
        .send({
          kind: 'ITEM',
          mediaCategory: 'VIDEO',
          mimeType: 'video/mp4',
          sizeBytes: 150 * 1024 * 1024,
        }),
    ]);
    const statuses = [p1.status, p2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([201, 400]);

    // Reset totalBytes to 0 and verify >3 concurrent active STG# blocked per member
    await ddb.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { PK: `CAP#${capsule.capsuleId}`, SK: 'META' },
        UpdateExpression: 'SET totalBytes = :zero',
        ExpressionAttributeValues: { ':zero': 0 },
      }),
    );
    // Abort the 1 active STG# first
    const activeId = p1.status === 201 ? p1.body.uploadId : p2.body.uploadId;
    await host
      .post(`/api/capsules/${capsule.capsuleId}/uploads/${activeId}/abort`)
      .set(mutateHeaders(ip_30))
      .expect(200);
    // Re-aborting an ABORTED STG# must fail
    await host
      .post(`/api/capsules/${capsule.capsuleId}/uploads/${activeId}/abort`)
      .set(mutateHeaders(ip_30))
      .expect(400);

    for (let i = 0; i < 3; i += 1) {
      await host
        .post(`/api/capsules/${capsule.capsuleId}/uploads/presign`)
        .set(mutateHeaders(ip_30))
        .send({
          kind: 'ITEM',
          mediaCategory: 'PHOTO',
          mimeType: 'image/jpeg',
          sizeBytes: 1024,
        })
        .expect(201);
    }
    const fourth = await host
      .post(`/api/capsules/${capsule.capsuleId}/uploads/presign`)
      .set(mutateHeaders(ip_30))
      .send({
        kind: 'ITEM',
        mediaCategory: 'PHOTO',
        mimeType: 'image/jpeg',
        sizeBytes: 1024,
      })
      .expect(429);
    expect(fourth.body.code).toBe('QUOTA_EXCEEDED');
  });

  it('completes 5 MB S3 Multipart upload, promotes staging/ -> media/, blocks STG# reuse, and rejects oversized multipart parts', async () => {
    const host = apiAgent(ctx.app);
    const createRes = await host
      .post('/api/capsules')
      .set(mutateHeaders(ip_31))
      .send({
        title: 'Multipart Upload Capsule',
        theme: 'CUSTOM',
        customThemeLabel: 'Winter Camp',
        unlockAt: Date.now() + 120_000,
        occasionTimezone: 'America/Los_Angeles',
        allowedTypes: ['VIDEO', 'PHOTO_SET'],
        allowPrivateNotes: true,
        maxDropsPerMember: 15,
        hostDisplayName: 'Host',
        hostPin: '1234',
        hostAnswerQuestion: 'Pet?',
        hostAnswerPhrase: 'Bruno',
      })
      .expect(201);
    const { capsule } = createRes.body;

    // 20 MB + 1024 bytes -> MULTIPART with 5 parts (4 * 5MB + 1024B)
    const partSize = 5 * 1024 * 1024;
    const totalSize = 4 * partSize + 1024;
    const presignRes = await host
      .post(`/api/capsules/${capsule.capsuleId}/uploads/presign`)
      .set(mutateHeaders(ip_31))
      .send({
        kind: 'ITEM',
        mediaCategory: 'VIDEO',
        mimeType: 'video/mp4',
        sizeBytes: totalSize,
      })
      .expect(201);

    expect(presignRes.body.mode).toBe('MULTIPART');
    expect(presignRes.body.partUrls).toHaveLength(5);

    const part1Buf = minimalMp4Bytes(partSize);
    const otherPartBuf = Buffer.alloc(partSize, 1);
    const lastPartBuf = Buffer.alloc(1024, 2);

    const uploadedParts: Array<{ partNumber: number; eTag: string }> = [];
    for (const p of presignRes.body.partUrls as Array<{ partNumber: number; url: string }>) {
      const body = p.partNumber === 1 ? part1Buf : p.partNumber === 5 ? lastPartBuf : otherPartBuf;
      const put = await putToPresignedUrl(p.url, body);
      expect(put.status).toBe(200);
      expect(put.eTag).toBeTruthy();
      uploadedParts.push({ partNumber: p.partNumber, eTag: put.eTag! });
    }

    // Fetch refreshed part URL via POST /part-urls
    const refreshPartRes = await host
      .post(`/api/capsules/${capsule.capsuleId}/uploads/${presignRes.body.uploadId}/part-urls`)
      .set(mutateHeaders(ip_31))
      .send({ partNumbers: [1] })
      .expect(200);
    expect(refreshPartRes.body.partUrls[0].partNumber).toBe(1);

    const completeRes = await host
      .post(`/api/capsules/${capsule.capsuleId}/uploads/${presignRes.body.uploadId}/complete`)
      .set(mutateHeaders(ip_31))
      .send({ parts: uploadedParts })
      .expect(200);
    expect(completeRes.body.verifiedBytes).toBe(totalSize);

    // Commit item -> promotes staging/ -> media/ and deletes staging/
    const itemRes = await host
      .post(`/api/capsules/${capsule.capsuleId}/items`)
      .set(mutateHeaders(ip_31))
      .send({ type: 'VIDEO', uploadIds: [presignRes.body.uploadId], text: 'Party clip' })
      .expect(201);
    const mediaKey = itemRes.body.item.mediaItems[0].key as string;
    expect(mediaKey.startsWith(`media/${capsule.capsuleId}/`)).toBe(true);

    // Verify media/ exists with replaced ContentType and staging/ was deleted
    const headMedia = await s3.send(
      new HeadObjectCommand({ Bucket: mediaBucket, Key: mediaKey }),
    );
    expect(headMedia.ContentType).toBe('video/mp4');
    await expect(
      s3.send(new HeadObjectCommand({ Bucket: mediaBucket, Key: presignRes.body.stagingKey })),
    ).rejects.toBeDefined();

    // STG# reuse blocked
    await host
      .post(`/api/capsules/${capsule.capsuleId}/items`)
      .set(mutateHeaders(ip_31))
      .send({ type: 'VIDEO', uploadIds: [presignRes.body.uploadId] })
      .expect(400);

    // Oversized multipart parts (> declaredBytes) must abort and return 413
    const declaredSmall = 20 * 1024 * 1024 + 1;
    const oversizePresign = await host
      .post(`/api/capsules/${capsule.capsuleId}/uploads/presign`)
      .set(mutateHeaders(ip_31))
      .send({
        kind: 'ITEM',
        mediaCategory: 'VIDEO',
        mimeType: 'video/mp4',
        sizeBytes: declaredSmall,
      })
      .expect(201);
    // Upload 5 parts where part 5 is 2048 bytes (> declaredSmall)
    const badParts: Array<{ partNumber: number; eTag: string }> = [];
    for (const p of oversizePresign.body.partUrls as Array<{ partNumber: number; url: string }>) {
      const body = p.partNumber === 1 ? part1Buf : p.partNumber === 5 ? Buffer.alloc(2048, 3) : otherPartBuf;
      const put = await putToPresignedUrl(p.url, body);
      badParts.push({ partNumber: p.partNumber, eTag: put.eTag! });
    }
    const failComplete = await host
      .post(`/api/capsules/${capsule.capsuleId}/uploads/${oversizePresign.body.uploadId}/complete`)
      .set(mutateHeaders(ip_31))
      .send({ parts: badParts })
      .expect(413);
    expect(failComplete.body.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('handles PATCH/DELETE optimistic locks, Private Note zero-EVT# isolation, aliases, token/email rotation, voting & moderation', async () => {
    const host = apiAgent(ctx.app);
    const guest1 = apiAgent(ctx.app);
    const guest2 = apiAgent(ctx.app);

    const createRes = await host
      .post('/api/capsules')
      .set(mutateHeaders(ip_32))
      .send({
        title: 'Notes, Aliases & Voting',
        theme: 'CHRISTMAS_HEARTH',
        unlockAt: Date.now() + 120_000,
        occasionTimezone: 'Asia/Kolkata',
        allowedTypes: ['PHOTO_SET', 'PREDICTION'],
        allowPrivateNotes: true,
        maxDropsPerMember: 15,
        hostDisplayName: 'Aarav',
        hostPin: '1234',
        hostAnswerQuestion: 'Pet?',
        hostAnswerPhrase: 'Bruno',
      })
      .expect(201);
    const { capsule, member: hostMember } = createRes.body;

    const g1Join = await guest1
      .post(`/api/capsules/${capsule.capsuleId}/join`)
      .set(mutateHeaders(ip_33))
      .send({
        displayName: 'Priya',
        pin: '2222',
        answerQuestion: 'Street?',
        answerPhrase: 'Oak',
      })
      .expect(201);
    const g2Join = await guest2
      .post(`/api/capsules/${capsule.capsuleId}/join`)
      .set(mutateHeaders(ip_34))
      .send({
        displayName: 'Rohan',
        pin: '3333',
        answerQuestion: 'Street?',
        answerPhrase: 'Pine',
      })
      .expect(201);

    // Viewer-private alias isolated to guest1
    await guest1
      .put(`/api/capsules/${capsule.capsuleId}/aliases/${hostMember.memberId}`)
      .set(mutateHeaders(ip_33))
      .send({ aliasName: 'Big Bro' })
      .expect(200);
    const g1Me = await guest1
      .get(`/api/capsules/${capsule.capsuleId}/me`)
      .set(readHeaders(ip_33))
      .expect(200);
    const g2Me = await guest2
      .get(`/api/capsules/${capsule.capsuleId}/me`)
      .set(readHeaders(ip_34))
      .expect(200);
    expect(g1Me.body.aliases[hostMember.memberId]).toBe('Big Bro');
    expect(g2Me.body.aliases[hostMember.memberId]).toBeUndefined();

    // Email add -> auto-rotates save token; email null -> removes email + encryptedSaveToken
    const emailSet = await guest1
      .patch(`/api/capsules/${capsule.capsuleId}/me/email`)
      .set(mutateHeaders(ip_33))
      .send({ email: 'priya@example.com' })
      .expect(200);
    expect(emailSet.body.hasEmail).toBe(true);
    expect(emailSet.body.personalSaveLink).toContain('?key=');
    const emailCleared = await guest1
      .patch(`/api/capsules/${capsule.capsuleId}/me/email`)
      .set(mutateHeaders(ip_33))
      .send({ email: null })
      .expect(200);
    expect(emailCleared.body.hasEmail).toBe(false);
    const memRow = await ddb.send(
      new GetCommand({
        TableName: tableName,
        Key: { PK: `CAP#${capsule.capsuleId}`, SK: `MEM#${g1Join.body.member.memberId}` },
      }),
    );
    expect(memRow.Item?.email).toBeUndefined();
    expect(memRow.Item?.encryptedSaveToken).toBeUndefined();

    // Private note create/patch/delete emits ZERO EVT# and keeps stateVersion unchanged
    const metaBeforeNote = await ddb.send(
      new GetCommand({ TableName: tableName, Key: { PK: `CAP#${capsule.capsuleId}`, SK: 'META' } }),
    );
    const versionBeforeNote = Number(metaBeforeNote.Item?.stateVersion);

    const pNoteRes = await guest2
      .post(`/api/capsules/${capsule.capsuleId}/private-notes`)
      .set(mutateHeaders(ip_34))
      .send({
        recipientMemberIds: [g1Join.body.member.memberId],
        keepVisibleToSender: false,
        attachmentType: 'TEXT',
        text: 'Secret note for Priya only',
      })
      .expect(201);
    // Reject empty TEXT note patch and non-member recipientMemberIds
    await guest2
      .patch(`/api/capsules/${capsule.capsuleId}/private-notes/${pNoteRes.body.noteId}`)
      .set(mutateHeaders(ip_34))
      .send({ text: '' })
      .expect(400);
    await guest2
      .patch(`/api/capsules/${capsule.capsuleId}/private-notes/${pNoteRes.body.noteId}`)
      .set(mutateHeaders(ip_34))
      .send({ recipientMemberIds: ['non-existent-member'] })
      .expect(400);
    await guest2
      .patch(`/api/capsules/${capsule.capsuleId}/private-notes/${pNoteRes.body.noteId}`)
      .set(mutateHeaders(ip_34))
      .send({ text: 'Updated secret note for Priya' })
      .expect(200);

    const metaAfterNote = await ddb.send(
      new GetCommand({ TableName: tableName, Key: { PK: `CAP#${capsule.capsuleId}`, SK: 'META' } }),
    );
    expect(Number(metaAfterNote.Item?.stateVersion)).toBe(versionBeforeNote);

    // Photo item create + PATCH with addUploadIds + concurrent DELETE keeps META.totalBytes exact
    const up1 = await host
      .post(`/api/capsules/${capsule.capsuleId}/uploads/presign`)
      .set(mutateHeaders(ip_32))
      .send({
        kind: 'ITEM',
        mediaCategory: 'PHOTO',
        mimeType: 'image/jpeg',
        sizeBytes: minimalJpegBytes().length,
      })
      .expect(201);
    await putToPresignedUrl(up1.body.putUrl, minimalJpegBytes(), 'image/jpeg');
    const itemCreated = await host
      .post(`/api/capsules/${capsule.capsuleId}/items`)
      .set(mutateHeaders(ip_32))
      .send({ type: 'PHOTO_SET', uploadIds: [up1.body.uploadId], text: 'Photo 1', creditedName: 'Dadi' })
      .expect(201);

    // Clearing creditedName with "" must actually remove it
    const clearedCredit = await host
      .patch(`/api/capsules/${capsule.capsuleId}/items/${itemCreated.body.item.itemId}`)
      .set(mutateHeaders(ip_32))
      .send({ creditedName: '' })
      .expect(200);
    expect(clearedCredit.body.item.creditedName).toBeUndefined();

    const up2 = await host
      .post(`/api/capsules/${capsule.capsuleId}/uploads/presign`)
      .set(mutateHeaders(ip_32))
      .send({
        kind: 'PATCH_ITEM',
        targetId: itemCreated.body.item.itemId,
        mediaCategory: 'PHOTO',
        mimeType: 'image/jpeg',
        sizeBytes: minimalJpegBytes().length,
      })
      .expect(201);
    await putToPresignedUrl(up2.body.putUrl, minimalJpegBytes(), 'image/jpeg');
    const patched = await host
      .patch(`/api/capsules/${capsule.capsuleId}/items/${itemCreated.body.item.itemId}`)
      .set(mutateHeaders(ip_32))
      .send({
        keepMediaKeys: [itemCreated.body.item.mediaItems[0].key],
        addUploadIds: [up2.body.uploadId],
      })
      .expect(200);
    expect(patched.body.item.mediaItems).toHaveLength(2);

    // Concurrent PATCH + DELETE on another photo item keeps META.totalBytes exact
    const upRace1 = await host
      .post(`/api/capsules/${capsule.capsuleId}/uploads/presign`)
      .set(mutateHeaders(ip_32))
      .send({
        kind: 'ITEM',
        mediaCategory: 'PHOTO',
        mimeType: 'image/jpeg',
        sizeBytes: minimalJpegBytes().length,
      })
      .expect(201);
    await putToPresignedUrl(upRace1.body.putUrl, minimalJpegBytes(), 'image/jpeg');
    const raceItem = await host
      .post(`/api/capsules/${capsule.capsuleId}/items`)
      .set(mutateHeaders(ip_32))
      .send({ type: 'PHOTO_SET', uploadIds: [upRace1.body.uploadId], text: 'Race item' })
      .expect(201);
    const upRace2 = await host
      .post(`/api/capsules/${capsule.capsuleId}/uploads/presign`)
      .set(mutateHeaders(ip_32))
      .send({
        kind: 'PATCH_ITEM',
        targetId: raceItem.body.item.itemId,
        mediaCategory: 'PHOTO',
        mimeType: 'image/jpeg',
        sizeBytes: minimalJpegBytes().length,
      })
      .expect(201);
    await putToPresignedUrl(upRace2.body.putUrl, minimalJpegBytes(), 'image/jpeg');

    const [racePatchRes, raceDeleteRes] = await Promise.all([
      host
        .patch(`/api/capsules/${capsule.capsuleId}/items/${raceItem.body.item.itemId}`)
        .set(mutateHeaders(ip_32))
        .send({
          keepMediaKeys: [raceItem.body.item.mediaItems[0].key],
          addUploadIds: [upRace2.body.uploadId],
        }),
      host
        .delete(`/api/capsules/${capsule.capsuleId}/items/${raceItem.body.item.itemId}`)
        .set(mutateHeaders(ip_32)),
    ]);
    expect([200, 404, 409]).toContain(racePatchRes.status);
    expect([200, 404, 409]).toContain(raceDeleteRes.status);
    // Ensure raceItem is deleted if PATCH won first, then verify META.totalBytes equals patched item's exact bytes
    await host
      .delete(`/api/capsules/${capsule.capsuleId}/items/${raceItem.body.item.itemId}`)
      .set(mutateHeaders(ip_32));
    const metaAfterRace = await ddb.send(
      new GetCommand({ TableName: tableName, Key: { PK: `CAP#${capsule.capsuleId}`, SK: 'META' } }),
    );
    expect(Number(metaAfterRace.Item?.totalBytes)).toBe(patched.body.item.totalBytes);

    // Two predictions for voting & Host moderation delete test
    const predKeep = await host
      .post(`/api/capsules/${capsule.capsuleId}/items`)
      .set(mutateHeaders(ip_32))
      .send({ type: 'PREDICTION', text: 'Kept prediction' })
      .expect(201);
    const predMod = await guest1
      .post(`/api/capsules/${capsule.capsuleId}/items`)
      .set(mutateHeaders(ip_33))
      .send({ type: 'PREDICTION', text: 'Deleted prediction' })
      .expect(201);

    // Fast-forward capsule directly to UNLOCKED for reveal & voting verification
    await ddb.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { PK: `CAP#${capsule.capsuleId}`, SK: 'META' },
        UpdateExpression: 'SET #s = :u, unlockAt = :past, sealedAt = :past, unlockedAt = :past',
        ExpressionAttributeNames: { '#s': 'status' },
        ExpressionAttributeValues: { ':u': 'UNLOCKED', ':past': Date.now() - 1000 },
      }),
    );

    // Concurrent votes on predictions must retry cleanly without 500
    await Promise.all([
      guest1
        .post(`/api/capsules/${capsule.capsuleId}/items/${predKeep.body.item.itemId}/vote`)
        .set(mutateHeaders(ip_33))
        .send({ verdict: 'SPOT_ON' })
        .expect(200),
      guest2
        .post(`/api/capsules/${capsule.capsuleId}/items/${predKeep.body.item.itemId}/vote`)
        .set(mutateHeaders(ip_34))
        .send({ verdict: 'SPOT_ON' })
        .expect(200),
    ]);
    const toggleVote = await guest1
      .post(`/api/capsules/${capsule.capsuleId}/items/${predKeep.body.item.itemId}/vote`)
      .set(mutateHeaders(ip_33))
      .send({ verdict: 'NOT_EVEN_CLOSE' })
      .expect(200);
    expect(toggleVote.body).toMatchObject({
      myVote: 'NOT_EVEN_CLOSE',
      spotOnCount: 1,
      notEvenCloseCount: 1,
    });

    await host
      .post(`/api/capsules/${capsule.capsuleId}/items/${predMod.body.item.itemId}/vote`)
      .set(mutateHeaders(ip_32))
      .send({ verdict: 'SPOT_ON' })
      .expect(200);

    // Host moderation delete on UNLOCKED item -> excludes deleted prediction's VOTE# from oracleLeaderboard
    await host
      .delete(`/api/capsules/${capsule.capsuleId}/items/${predMod.body.item.itemId}`)
      .set(mutateHeaders(ip_32))
      .expect(200);

    const revealG1 = await guest1
      .get(`/api/capsules/${capsule.capsuleId}/reveal`)
      .set(readHeaders(ip_33))
      .expect(200);
    expect(revealG1.body.privateNotes).toHaveLength(1);
    expect(revealG1.body.privateNotes[0].text).toBe('Updated secret note for Priya');
    expect(
      revealG1.body.oracleLeaderboard.some(
        (e: { memberId: string }) => e.memberId === g1Join.body.member.memberId,
      ),
    ).toBe(false);

    // Sender with keepVisibleToSender: false AND Host see 0 private notes
    const revealG2 = await guest2
      .get(`/api/capsules/${capsule.capsuleId}/reveal`)
      .set(readHeaders(ip_34))
      .expect(200);
    expect(revealG2.body.privateNotes).toHaveLength(0);

    const revealHost = await host
      .get(`/api/capsules/${capsule.capsuleId}/reveal`)
      .set(readHeaders(ip_32))
      .expect(200);
    expect(revealHost.body.privateNotes).toHaveLength(0);

    // Verify zero EVT# entries mention private note IDs
    const evts = await ddb.send(
      new QueryCommand({
        TableName: tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :evt)',
        ExpressionAttributeValues: { ':pk': `CAP#${capsule.capsuleId}`, ':evt': 'EVT#' },
      }),
    );
    const serializedEvts = JSON.stringify(evts.Items ?? []);
    expect(serializedEvts).not.toContain(pNoteRes.body.noteId);
    expect(serializedEvts).not.toContain('Updated secret note for Priya');

    // Sender can also delete an unsealed Private Note cleanly via DELETE /private-notes/:noteId
    const tempCap = await host
      .post('/api/capsules')
      .set(mutateHeaders(ip_30))
      .send({
        title: 'Delete Note Check',
        theme: 'CHRISTMAS_HEARTH',
        unlockAt: Date.now() + 120_000,
        occasionTimezone: 'UTC',
        allowedTypes: ['PREDICTION'],
        allowPrivateNotes: true,
        maxDropsPerMember: 15,
        hostDisplayName: 'Host',
        hostPin: '1234',
        hostAnswerQuestion: 'Color?',
        hostAnswerPhrase: 'Red',
      })
      .expect(201);
    const delNote = await host
      .post(`/api/capsules/${tempCap.body.capsule.capsuleId}/private-notes`)
      .set(mutateHeaders(ip_30))
      .send({
        recipientMemberIds: [tempCap.body.member.memberId],
        keepVisibleToSender: true,
        attachmentType: 'TEXT',
        text: 'Note to delete',
      })
      .expect(201);
    await host
      .delete(`/api/capsules/${tempCap.body.capsule.capsuleId}/private-notes/${delNote.body.noteId}`)
      .set(mutateHeaders(ip_30))
      .expect(200);
  });
});
