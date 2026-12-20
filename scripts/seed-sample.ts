import { randomBytes, scryptSync, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';

export const SAMPLE_CAPSULE_ID = 'sample-festive-2026';
export const SAMPLE_SLUG = 'sample-winter-hearth-2026';
export const SAMPLE_ROOM_CODE = 'SMPL26';

export interface SeedSampleOptions {
  env?: 'local' | 'prod';
  region?: string;
  tableName?: string;
  mediaBucket?: string;
  dynamodbEndpoint?: string;
  s3Endpoint?: string;
}

// Compute standard IEEE 802.3 CRC32 for valid PNG chunks
function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i]!;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/** Synthesize a valid warm festive-gradient PNG binary without external fixtures. */
export function buildSamplePngBuffer(width = 160, height = 120): Buffer {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter None
    for (let x = 0; x < width; x += 1) {
      const idx = rowStart + 1 + x * 3;
      const dx = (x - width / 2) / (width / 2);
      const dy = (y - height / 2) / (height / 2);
      const glow = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy));
      raw[idx] = Math.min(255, Math.round(130 + 125 * glow)); // R
      raw[idx + 1] = Math.min(255, Math.round(35 + 155 * glow * glow)); // G
      raw[idx + 2] = Math.min(255, Math.round(25 + 45 * glow)); // B
    }
  }
  const idat = deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Synthesize a valid 1.5s 16-bit PCM mono WAV festive chime. */
export function buildSampleWavBuffer(): Buffer {
  const sampleRate = 16_000;
  const durationSec = 1.5;
  const numSamples = Math.floor(sampleRate * durationSec);
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16); // PCM fmt chunk size
  buf.writeUInt16LE(1, 20); // PCM format
  buf.writeUInt16LE(1, 22); // Mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // ByteRate
  buf.writeUInt16LE(2, 32); // BlockAlign
  buf.writeUInt16LE(16, 34); // BitsPerSample
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);

  const notes = [440, 554.37, 659.25];
  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const freq = notes[Math.min(notes.length - 1, Math.floor(t / 0.5))]!;
    const env = Math.exp(-3 * (t % 0.5));
    const sample = Math.round(Math.sin(2 * Math.PI * freq * t) * env * 12000);
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

function hashSecret(plain: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(plain, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('hex')}$${derived.toString('hex')}`;
}

function sha256Hex(raw: string): string {
  return createHash('sha256').update(raw, 'utf8').digest('hex');
}

export async function seedSample(
  options: SeedSampleOptions = {},
): Promise<{ capsuleId: string; slug: string; roomCode: string; mediaKeys: string[] }> {
  const cliArgs = parseCliArgs();
  const envMode = options.env ?? cliArgs.env ?? (process.argv.includes('--prod') ? 'prod' : 'local');
  const isLocal = envMode === 'local';
  const region = options.region ?? cliArgs.region ?? process.env.AWS_REGION ?? 'ap-southeast-2';
  const tableName = options.tableName ?? cliArgs.tableName ?? process.env.TABLE_NAME ?? 'FestiveCapsulesTable';
  const mediaBucket =
    options.mediaBucket ??
    cliArgs.mediaBucket ??
    process.env.MEDIA_BUCKET ??
    (isLocal ? 'festive-capsule-media-local' : undefined);

  if (!mediaBucket) {
    throw new Error(
      '[seed-sample] --env prod requires --bucket <MediaBucketName> or MEDIA_BUCKET env var (see FestiveCapsuleStack.MediaBucketName output).',
    );
  }
  const ddbClient = new DynamoDBClient({
    region,
    ...(isLocal
      ? {
          endpoint:
            options.dynamodbEndpoint ?? process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000',
          credentials: {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test',
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test',
          },
        }
      : {}),
  });
  const ddb = DynamoDBDocumentClient.from(ddbClient, {
    marshallOptions: { removeUndefinedValues: true },
  });

  const s3 = new S3Client({
    region,
    ...(isLocal
      ? {
          endpoint: options.s3Endpoint ?? process.env.S3_ENDPOINT ?? 'http://localhost:4566',
          forcePathStyle: true,
          credentials: {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test',
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test',
          },
        }
      : {}),
  });

  const pngBytes = buildSamplePngBuffer();
  const wavBytes = buildSampleWavBuffer();
  const photoKey = `media/${SAMPLE_CAPSULE_ID}/sample-item-photo/hearth-reunion.png`;
  const voiceKey = `media/${SAMPLE_CAPSULE_ID}/sample-item-voice/midnight-toast.wav`;

  await s3.send(
    new PutObjectCommand({
      Bucket: mediaBucket,
      Key: photoKey,
      Body: pngBytes,
      ContentType: 'image/png',
    }),
  );
  await s3.send(
    new PutObjectCommand({
      Bucket: mediaBucket,
      Key: voiceKey,
      Body: wavBytes,
      ContentType: 'audio/wav',
    }),
  );

  const now = Date.now();
  const createdAt = now - 365 * 24 * 60 * 60 * 1000;
  const unlockAt = now - 3600_000;
  const totalBytes = pngBytes.length + wavBytes.length;

  const pk = `CAP#${SAMPLE_CAPSULE_ID}`;
  const writes: Record<string, unknown>[] = [
    {
      PK: pk,
      SK: 'META',
      capsuleId: SAMPLE_CAPSULE_ID,
      slug: SAMPLE_SLUG,
      roomCode: SAMPLE_ROOM_CODE,
      title: 'Winter Hearth 2025 → 2026 Reunion',
      theme: 'CHRISTMAS_HEARTH',
      status: 'UNLOCKED',
      unlockAt,
      sealedAt: createdAt + 86_400_000,
      unlockedAt: unlockAt,
      unlockEmailsSent: true,
      occasionTimezone: 'Australia/Sydney',
      hostMemberId: 'mem-sample-host',
      settings: {
        allowedTypes: ['PHOTO_SET', 'VOICE', 'VIDEO', 'PREDICTION'],
        allowPrivateNotes: true,
        maxDropsPerMember: 15,
        maxPrivateNotes: 20,
      },
      totalBytes,
      itemCount: 4,
      privateNoteCount: 1,
      stateVersion: 5,
      isSample: true,
      createdAt,
      updatedAt: now,
    },
    {
      PK: `SLUG#${SAMPLE_SLUG}`,
      SK: 'LOCK',
      capsuleId: SAMPLE_CAPSULE_ID,
      createdAt,
    },
    {
      PK: `CODE#${SAMPLE_ROOM_CODE}`,
      SK: 'LOCK',
      capsuleId: SAMPLE_CAPSULE_ID,
      createdAt,
    },
    {
      PK: pk,
      SK: 'MEM#mem-sample-host',
      memberId: 'mem-sample-host',
      role: 'HOST',
      displayName: 'Maya',
      pinHash: hashSecret('9876'),
      answerQuestion: 'Favourite winter drink?',
      answerHash: hashSecret('masala chai'),
      tokenHash: sha256Hex('sample-host-readonly-token'),
      joinedAt: createdAt,
      lastSeenAt: now,
      dropCount: 2,
      privateNoteCount: 1,
      failedPinAttempts: 0,
      pinLockedUntil: 0,
      failedAnswerAttempts: 0,
      answerLockedUntil: 0,
    },
    {
      PK: pk,
      SK: 'MEM#mem-sample-recipient',
      memberId: 'mem-sample-recipient',
      role: 'MEMBER',
      displayName: 'Aarav',
      pinHash: hashSecret('1234'),
      answerQuestion: 'Which city hosted the bonfire?',
      answerHash: hashSecret('melbourne'),
      tokenHash: sha256Hex('sample-recipient-readonly-token'),
      joinedAt: createdAt + 10_000,
      lastSeenAt: now,
      dropCount: 1,
      privateNoteCount: 0,
      failedPinAttempts: 0,
      pinLockedUntil: 0,
      failedAnswerAttempts: 0,
      answerLockedUntil: 0,
    },
    {
      PK: pk,
      SK: 'MEM#mem-sample-friend',
      memberId: 'mem-sample-friend',
      role: 'MEMBER',
      displayName: 'Priya',
      pinHash: hashSecret('2468'),
      answerQuestion: 'Team boardgame winner?',
      answerHash: hashSecret('catan'),
      tokenHash: sha256Hex('sample-friend-readonly-token'),
      joinedAt: createdAt + 20_000,
      lastSeenAt: now - 120_000,
      dropCount: 1,
      privateNoteCount: 0,
      failedPinAttempts: 0,
      pinLockedUntil: 0,
      failedAnswerAttempts: 0,
      answerLockedUntil: 0,
    },
    {
      PK: pk,
      SK: 'ITEM#sample-item-photo',
      itemId: 'sample-item-photo',
      authorMemberId: 'mem-sample-host',
      type: 'PHOTO_SET',
      text: 'Candlelit hot chocolate table right before midnight!',
      mediaItems: [
        {
          key: photoKey,
          mimeType: 'image/png',
          sizeBytes: pngBytes.length,
          order: 0,
        },
      ],
      totalBytes: pngBytes.length,
      spotOnCount: 0,
      notEvenCloseCount: 0,
      createdAt: createdAt + 60_000,
      updatedAt: createdAt + 60_000,
    },
    {
      PK: pk,
      SK: 'ITEM#sample-item-voice',
      itemId: 'sample-item-voice',
      authorMemberId: 'mem-sample-friend',
      creditedName: 'Everyone at Table 2',
      type: 'VOICE',
      text: 'Three cheers to surviving winter assignments together!',
      mediaItems: [
        {
          key: voiceKey,
          mimeType: 'audio/wav',
          sizeBytes: wavBytes.length,
          order: 0,
        },
      ],
      totalBytes: wavBytes.length,
      spotOnCount: 0,
      notEvenCloseCount: 0,
      createdAt: createdAt + 120_000,
      updatedAt: createdAt + 120_000,
    },
    {
      PK: pk,
      SK: 'ITEM#sample-item-pred-1',
      itemId: 'sample-item-pred-1',
      authorMemberId: 'mem-sample-host',
      type: 'PREDICTION',
      targetName: 'Aarav',
      text: 'Aarav will finally adopt a golden retriever before September!',
      mediaItems: [],
      totalBytes: 0,
      spotOnCount: 2,
      notEvenCloseCount: 0,
      createdAt: createdAt + 180_000,
      updatedAt: createdAt + 180_000,
    },
    {
      PK: pk,
      SK: 'ITEM#sample-item-pred-2',
      itemId: 'sample-item-pred-2',
      authorMemberId: 'mem-sample-recipient',
      type: 'PREDICTION',
      targetName: 'Priya',
      text: 'Priya learns sourdough baking and brings loaves to every dinner.',
      mediaItems: [],
      totalBytes: 0,
      spotOnCount: 1,
      notEvenCloseCount: 1,
      createdAt: createdAt + 240_000,
      updatedAt: createdAt + 240_000,
    },
    {
      PK: pk,
      SK: 'VOTE#sample-item-pred-1#mem-sample-recipient',
      itemId: 'sample-item-pred-1',
      voterMemberId: 'mem-sample-recipient',
      verdict: 'SPOT_ON',
      createdAt: unlockAt + 900,
      updatedAt: unlockAt + 900,
    },
    {
      PK: pk,
      SK: 'VOTE#sample-item-pred-1#mem-sample-friend',
      itemId: 'sample-item-pred-1',
      voterMemberId: 'mem-sample-friend',
      verdict: 'SPOT_ON',
      createdAt: unlockAt + 1000,
      updatedAt: unlockAt + 1000,
    },
    {
      PK: pk,
      SK: 'VOTE#sample-item-pred-2#mem-sample-host',
      itemId: 'sample-item-pred-2',
      voterMemberId: 'mem-sample-host',
      verdict: 'SPOT_ON',
      createdAt: unlockAt + 1100,
      updatedAt: unlockAt + 1100,
    },
    {
      PK: pk,
      SK: 'VOTE#sample-item-pred-2#mem-sample-friend',
      itemId: 'sample-item-pred-2',
      voterMemberId: 'mem-sample-friend',
      verdict: 'NOT_EVEN_CLOSE',
      createdAt: unlockAt + 1200,
      updatedAt: unlockAt + 1200,
    },
    {
      PK: pk,
      SK: 'NOTE#sample-note-aarav',
      noteId: 'sample-note-aarav',
      senderMemberId: 'mem-sample-host',
      recipientMemberIds: ['mem-sample-recipient'],
      keepVisibleToSender: true,
      attachmentType: 'TEXT',
      text: 'Hey Aarav — thank you for keeping our whole crew laughing this year. Proud of everything ahead for you!',
      mediaItems: [],
      totalBytes: 0,
      createdAt: createdAt + 300_000,
      updatedAt: createdAt + 300_000,
    },
  ];

  for (const item of writes) {
    await ddb.send(new PutCommand({ TableName: tableName, Item: item }));
  }

  return {
    capsuleId: SAMPLE_CAPSULE_ID,
    slug: SAMPLE_SLUG,
    roomCode: SAMPLE_ROOM_CODE,
    mediaKeys: [photoKey, voiceKey],
  };
}

function parseCliArgs(): SeedSampleOptions {
  const args = process.argv.slice(2);
  let env: 'local' | 'prod' = 'local';
  let region: string | undefined;
  let tableName: string | undefined;
  let mediaBucket: string | undefined;

  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--env' && (args[i + 1] === 'prod' || args[i + 1] === 'local')) {
      env = args[i + 1] as 'local' | 'prod';
      i += 1;
    } else if (args[i] === '--prod') {
      env = 'prod';
    } else if (args[i] === '--region' && args[i + 1]) {
      region = args[i + 1];
      i += 1;
    } else if (args[i] === '--table' && args[i + 1]) {
      tableName = args[i + 1];
      i += 1;
    } else if (args[i] === '--bucket' && args[i + 1]) {
      mediaBucket = args[i + 1];
      i += 1;
    }
  }
  return { env, region, tableName, mediaBucket };
}

const isEntrypoint =
  process.argv[1] !== undefined &&
  import.meta.url.toLowerCase() === pathToFileURL(process.argv[1]).href.toLowerCase();

if (isEntrypoint) {
  seedSample(parseCliArgs())
    .then((res) => {
      console.log('[seed-sample] Seeded sample capsule:', JSON.stringify(res));
    })
    .catch((err) => {
      console.error('[seed-sample] Failed:', err);
      process.exit(1);
    });
}
