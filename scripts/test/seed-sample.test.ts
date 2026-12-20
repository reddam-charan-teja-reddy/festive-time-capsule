import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { SampleCapsuleResponseSchema } from '@festive/shared';
import { describe, expect, it } from 'vitest';
import { bootstrapLocal } from '../bootstrap-local.js';
import {
  SAMPLE_CAPSULE_ID,
  SAMPLE_ROOM_CODE,
  SAMPLE_SLUG,
  seedSample,
} from '../seed-sample.js';

describe('scripts/seed-sample.ts', () => {
  it('fails fast in prod mode if mediaBucket is omitted', async () => {
    const prevBucket = process.env.MEDIA_BUCKET;
    delete process.env.MEDIA_BUCKET;
    try {
      await expect(seedSample({ env: 'prod' })).rejects.toThrow(/requires --bucket/i);
    } finally {
      if (prevBucket !== undefined) process.env.MEDIA_BUCKET = prevBucket;
    }
  });

  it('idempotently seeds sample capsule, LOCK lookups, scrypt hashes, VOTE# parity, and media under media/', async () => {
    await bootstrapLocal();

    const first = await seedSample({ env: 'local' });
    const second = await seedSample({ env: 'local' });

    expect(first.capsuleId).toBe(SAMPLE_CAPSULE_ID);
    expect(second.capsuleId).toBe(SAMPLE_CAPSULE_ID);
    expect(first.mediaKeys.length).toBeGreaterThanOrEqual(2);
    for (const key of first.mediaKeys) {
      expect(key.startsWith(`media/${SAMPLE_CAPSULE_ID}/`)).toBe(true);
      expect(key.startsWith('staging/')).toBe(false);
    }

    const s3 = new S3Client({
      region: 'ap-southeast-2',
      endpoint: process.env.S3_ENDPOINT ?? 'http://localhost:4566',
      forcePathStyle: true,
      credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
    });

    const staged = await s3.send(
      new ListObjectsV2Command({
        Bucket: 'festive-capsule-media-local',
        Prefix: `staging/${SAMPLE_CAPSULE_ID}/`,
      }),
    );
    expect(staged.Contents ?? []).toHaveLength(0);

    for (const key of first.mediaKeys) {
      const obj = await s3.send(
        new GetObjectCommand({
          Bucket: 'festive-capsule-media-local',
          Key: key,
        }),
      );
      const bytes = await obj.Body!.transformToByteArray();
      expect(bytes.length).toBeGreaterThan(32);
      if (key.endsWith('.png')) {
        expect(Array.from(bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
      }
      if (key.endsWith('.wav')) {
        expect(Buffer.from(bytes.slice(0, 4)).toString('ascii')).toBe('RIFF');
      }
    }

    const ddb = DynamoDBDocumentClient.from(
      new DynamoDBClient({
        region: 'ap-southeast-2',
        endpoint: process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000',
        credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
      }),
    );

    const metaRes = await ddb.send(
      new GetCommand({
        TableName: 'FestiveCapsulesTable',
        Key: { PK: `CAP#${SAMPLE_CAPSULE_ID}`, SK: 'META' },
      }),
    );
    expect(metaRes.Item?.isSample).toBe(true);
    expect(metaRes.Item?.status).toBe('UNLOCKED');
    expect(metaRes.Item?.roomCode).toBe(SAMPLE_ROOM_CODE);

    // Lookup rows must use SK: 'LOCK' to match CapsuleService.resolveCapsule
    const [slugLock, codeLock] = await Promise.all([
      ddb.send(
        new GetCommand({
          TableName: 'FestiveCapsulesTable',
          Key: { PK: `SLUG#${SAMPLE_SLUG}`, SK: 'LOCK' },
        }),
      ),
      ddb.send(
        new GetCommand({
          TableName: 'FestiveCapsulesTable',
          Key: { PK: `CODE#${SAMPLE_ROOM_CODE}`, SK: 'LOCK' },
        }),
      ),
    ]);
    expect(slugLock.Item?.capsuleId).toBe(SAMPLE_CAPSULE_ID);
    expect(codeLock.Item?.capsuleId).toBe(SAMPLE_CAPSULE_ID);

    const rows = await ddb.send(
      new QueryCommand({
        TableName: 'FestiveCapsulesTable',
        KeyConditionExpression: 'PK = :pk',
        ExpressionAttributeValues: { ':pk': `CAP#${SAMPLE_CAPSULE_ID}` },
      }),
    );
    const items = (rows.Items ?? []).filter((r) => String(r.SK).startsWith('ITEM#'));
    const notes = (rows.Items ?? []).filter((r) => String(r.SK).startsWith('NOTE#'));
    const votes = (rows.Items ?? []).filter((r) => String(r.SK).startsWith('VOTE#'));
    const members = (rows.Items ?? []).filter((r) => String(r.SK).startsWith('MEM#'));

    expect(items.length).toBeGreaterThanOrEqual(4);
    expect(notes.length).toBeGreaterThanOrEqual(1);
    expect(votes).toHaveLength(4);
    const recipient = members.find((m) => m.memberId === 'mem-sample-recipient');
    expect(recipient).toBeTruthy();
    expect(String(recipient?.pinHash)).toMatch(/^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);

    // Construct synthetic SampleCapsuleResponse from seeded records and validate strict Zod contract
    const parsed = SampleCapsuleResponseSchema.safeParse({
      capsule: {
        capsuleId: metaRes.Item!.capsuleId,
        slug: metaRes.Item!.slug,
        roomCode: metaRes.Item!.roomCode,
        title: metaRes.Item!.title,
        theme: metaRes.Item!.theme,
        status: metaRes.Item!.status,
        sealAt: null,
        unlockAt: metaRes.Item!.unlockAt,
        occasionTimezone: metaRes.Item!.occasionTimezone,
        hostMemberId: metaRes.Item!.hostMemberId,
        settings: {
          allowedTypes: metaRes.Item!.settings.allowedTypes,
          allowPrivateNotes: metaRes.Item!.settings.allowPrivateNotes,
          maxDropsPerMember: metaRes.Item!.settings.maxDropsPerMember,
          requiresPasscode: false,
        },
        itemCount: metaRes.Item!.itemCount,
        totalBytes: metaRes.Item!.totalBytes,
        stateVersion: metaRes.Item!.stateVersion,
        isSample: Boolean(metaRes.Item!.isSample),
        createdAt: metaRes.Item!.createdAt,
      },
      serverNow: Date.now(),
      members: members.map((m) => ({
        memberId: m.memberId,
        role: m.role,
        displayName: m.displayName,
        isOnline: false,
        lastSeenAt: m.lastSeenAt,
        dropCount: m.dropCount,
        joinedAt: m.joinedAt,
      })),
      items: items.map((it) => ({
        itemId: it.itemId,
        authorMemberId: it.authorMemberId,
        type: it.type,
        ...(it.text ? { text: it.text } : {}),
        ...(it.targetName ? { targetName: it.targetName } : {}),
        ...(it.creditedName ? { creditedName: it.creditedName } : {}),
        mediaItems: (it.mediaItems as Array<{ key: string; mimeType: string; sizeBytes: number; order: number }>).map((m) => ({
          ...m,
          url: `https://example.test/${m.key}`,
        })),
        spotOnCount: it.spotOnCount,
        notEvenCloseCount: it.notEvenCloseCount,
        myVote: null,
        createdAt: it.createdAt,
      })),
      privateNotes: notes.map((n) => ({
        noteId: n.noteId,
        senderMemberId: n.senderMemberId,
        recipientMemberIds: n.recipientMemberIds,
        keepVisibleToSender: n.keepVisibleToSender,
        attachmentType: n.attachmentType,
        ...(n.text ? { text: n.text } : {}),
        mediaItems: [],
        createdAt: n.createdAt,
      })),
      oracleLeaderboard: [
        { memberId: 'mem-sample-host', displayName: 'Maya', spotOnVotes: 2, totalVotes: 2 },
      ],
      demoCredentials: {
        sampleRecipientName: 'Aarav',
        samplePin: '1234',
      },
    });
    expect(parsed.success).toBe(true);
  });
});
