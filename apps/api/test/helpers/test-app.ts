import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule, configureApp } from '../../src/app.module.js';

export const TEST_ORIGIN = 'http://localhost:5173';

export interface TestAppContext {
  app: INestApplication;
  capturedLogs: string[];
  close: () => Promise<void>;
}

export function applyTestEnv(): void {
  process.env.NODE_ENV = 'test';
  process.env.AWS_REGION = 'ap-southeast-2';
  process.env.DYNAMODB_ENDPOINT = process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000';
  process.env.S3_ENDPOINT = process.env.S3_ENDPOINT ?? 'http://localhost:4566';
  process.env.AWS_ACCESS_KEY_ID = process.env.AWS_ACCESS_KEY_ID ?? 'test';
  process.env.AWS_SECRET_ACCESS_KEY = process.env.AWS_SECRET_ACCESS_KEY ?? 'test';
  process.env.TABLE_NAME = process.env.TABLE_NAME ?? 'FestiveCapsulesTable';
  process.env.MEDIA_BUCKET = process.env.MEDIA_BUCKET ?? 'festive-capsule-media-local';
  process.env.SESSION_SIGNING_SECRET =
    'test-session-signing-secret-must-be-at-least-32-chars';
  process.env.IP_PEPPER = 'test-ip-pepper-value';
  process.env.APP_ORIGIN = TEST_ORIGIN;
  process.env.ENABLE_LOCAL_SCHEDULER = 'true';
  process.env.SES_FROM_EMAIL = 'noreply@example.com';
}

export async function createTestApp(): Promise<TestAppContext> {
  applyTestEnv();
  const capturedLogs: string[] = [];
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleRef.createNestApplication();
  configureApp(app, {
    logSink: (msg: string) => capturedLogs.push(msg),
  });
  await app.init();

  return {
    app,
    capturedLogs,
    close: async () => {
      await app.close();
    },
  };
}

export function apiAgent(app: INestApplication) {
  return request.agent(app.getHttpServer());
}

let ipSeq = 0;
const RUN_PREFIX = `${Math.floor(Math.random() * 200) + 10}.${Math.floor(Math.random() * 200) + 10}`;

export function nextTestIp(): string {
  ipSeq += 1;
  return `10.${RUN_PREFIX}.${(ipSeq % 250) + 1}`;
}

export function mutateHeaders(ip = nextTestIp()) {
  return {
    'X-Capsule-Client': '1',
    Origin: TEST_ORIGIN,
    'CloudFront-Viewer-Address': `${ip}:54321`,
  };
}

export function readHeaders(ip = nextTestIp()) {
  return {
    'CloudFront-Viewer-Address': `${ip}:54321`,
  };
}

export function minimalJpegBytes(): Buffer {
  return Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
}

export function minimalMp4Bytes(size = 64): Buffer {
  const buf = Buffer.alloc(size, 0);
  // 0..3 size, 4..7 ftyp, 8..11 isom
  buf.writeUInt32BE(0x18, 0);
  buf.write('ftyp', 4, 'ascii');
  buf.write('isom', 8, 'ascii');
  return buf;
}

export async function putToPresignedUrl(
  url: string,
  body: Buffer,
  contentType?: string,
): Promise<{ status: number; eTag: string | null }> {
  const headers: Record<string, string> = {};
  if (contentType) {
    headers['Content-Type'] = contentType;
  }
  const res = await fetch(url, {
    method: 'PUT',
    headers,
    body: new Uint8Array(body),
  });
  const eTag = res.headers.get('etag') ?? res.headers.get('ETag');
  return { status: res.status, eTag };
}
