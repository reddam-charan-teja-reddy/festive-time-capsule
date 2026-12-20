import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DecryptCommand, EncryptCommand, KMSClient } from '@aws-sdk/client-kms';
import { S3Client } from '@aws-sdk/client-s3';
import { SchedulerClient } from '@aws-sdk/client-scheduler';
import { SendEmailCommand, SESClient } from '@aws-sdk/client-ses';
import { GetParameterCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  DynamoDBDocumentClient,
  QueryCommand,
  type QueryCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';

export interface AppSecrets {
  sessionSigningSecret: string;
  ipPepper: string;
  appOrigin: string;
}

export interface OutboxEmail {
  to: string;
  subject: string;
  html: string;
  sentAt: number;
}

@Injectable()
export class AwsService implements OnModuleDestroy {
  public readonly region: string;
  public readonly tableName: string;
  public readonly mediaBucket: string;
  public readonly kmsKeyArn: string | undefined;
  public readonly scheduleGroupName: string;
  public readonly schedulerRoleArn: string | undefined;
  public readonly workerFnArn: string | undefined;
  public readonly sesFromEmail: string;
  public readonly enableLocalScheduler: boolean;

  private readonly ddbRaw: DynamoDBClient;
  public readonly ddb: DynamoDBDocumentClient;
  public readonly s3: S3Client;
  public readonly kms: KMSClient;
  public readonly scheduler: SchedulerClient;
  public readonly ssm: SSMClient;
  public readonly ses: SESClient;

  public readonly devOutbox: OutboxEmail[] = [];
  private secretsCache: { value: AppSecrets; fetchedAt: number } | null = null;
  private secretsInFlight: Promise<AppSecrets> | null = null;

  constructor() {
    this.region = process.env.AWS_REGION ?? 'ap-southeast-2';
    this.tableName = process.env.TABLE_NAME ?? 'FestiveCapsulesTable';
    this.mediaBucket = process.env.MEDIA_BUCKET ?? 'festive-capsule-media-local';
    this.kmsKeyArn = process.env.KMS_KEY_ARN || undefined;
    this.scheduleGroupName =
      process.env.SCHEDULE_GROUP_NAME ?? 'festive-capsules-schedules';
    this.schedulerRoleArn = process.env.SCHEDULER_ROLE_ARN || undefined;
    this.workerFnArn = process.env.WORKER_FN_ARN || undefined;
    this.sesFromEmail = process.env.SES_FROM_EMAIL ?? 'noreply@example.com';
    this.enableLocalScheduler =
      process.env.ENABLE_LOCAL_SCHEDULER === 'true' ||
      process.env.NODE_ENV !== 'production';

    const ddbEndpoint = process.env.DYNAMODB_ENDPOINT || undefined;
    const s3Endpoint = process.env.S3_ENDPOINT || undefined;
    const localCredentials =
      ddbEndpoint || s3Endpoint
        ? {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test',
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test',
          }
        : undefined;

    this.ddbRaw = new DynamoDBClient({
      region: this.region,
      ...(ddbEndpoint ? { endpoint: ddbEndpoint } : {}),
      ...(localCredentials ? { credentials: localCredentials } : {}),
    });

    this.ddb = DynamoDBDocumentClient.from(this.ddbRaw, {
      marshallOptions: {
        removeUndefinedValues: true,
        convertEmptyValues: false,
      },
      unmarshallOptions: {
        wrapNumbers: false,
      },
    });

    this.s3 = new S3Client({
      region: this.region,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      ...(s3Endpoint ? { endpoint: s3Endpoint, forcePathStyle: true } : {}),
      ...(localCredentials ? { credentials: localCredentials } : {}),
    });

    this.kms = new KMSClient({ region: this.region });
    this.scheduler = new SchedulerClient({ region: this.region });
    this.ssm = new SSMClient({ region: this.region });
    this.ses = new SESClient({ region: this.region });
  }

  onModuleDestroy(): void {
    this.ddbRaw.destroy();
    this.s3.destroy();
    this.kms.destroy();
    this.scheduler.destroy();
    this.ssm.destroy();
    this.ses.destroy();
  }

  async queryAll<T = Record<string, unknown>>(
    input: Omit<QueryCommandInput, 'ExclusiveStartKey'>,
  ): Promise<T[]> {
    const items: T[] = [];
    let lastKey: Record<string, unknown> | undefined;
    do {
      const res = await this.ddb.send(
        new QueryCommand({
          ...input,
          ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
        }),
      );
      if (res.Items?.length) {
        items.push(...(res.Items as T[]));
      }
      lastKey = res.LastEvaluatedKey as Record<string, unknown> | undefined;
    } while (lastKey);
    return items;
  }

  async getSecrets(): Promise<AppSecrets> {
    const now = Date.now();
    if (this.secretsCache && now - this.secretsCache.fetchedAt < 300_000) {
      return this.secretsCache.value;
    }
    if (this.secretsInFlight) {
      return this.secretsInFlight;
    }

    this.secretsInFlight = (async () => {
      const [sessionSigningSecret, ipPepper, appOrigin] = await Promise.all([
        this.loadSecret(
          process.env.SESSION_SIGNING_SECRET_PARAM,
          process.env.SESSION_SIGNING_SECRET ??
            'local-dev-session-signing-secret-change-in-prod-32bytes',
        ),
        this.loadSecret(
          process.env.IP_PEPPER_PARAM,
          process.env.IP_PEPPER ?? 'local-dev-ip-pepper',
        ),
        this.loadSecret(
          process.env.APP_ORIGIN_PARAM,
          process.env.APP_ORIGIN ?? 'http://localhost:5173',
        ),
      ]);

      const value = { sessionSigningSecret, ipPepper, appOrigin };
      if (process.env.NODE_ENV === 'production') {
        if (
          sessionSigningSecret.startsWith('REPLACE-') ||
          sessionSigningSecret.startsWith('local-dev-') ||
          sessionSigningSecret.length < 16
        ) {
          throw new Error(
            'Production SESSION_SIGNING_SECRET is missing or still set to a placeholder',
          );
        }
        if (
          ipPepper.startsWith('REPLACE-') ||
          ipPepper.startsWith('local-dev-') ||
          ipPepper.length < 16
        ) {
          throw new Error(
            'Production IP_PEPPER is missing or still set to a placeholder',
          );
        }
        if (!appOrigin.startsWith('https://')) {
          throw new Error(
            `Production APP_ORIGIN must use https:// (got ${appOrigin})`,
          );
        }
      }
      this.secretsCache = { value, fetchedAt: Date.now() };
      return value;
    })().finally(() => {
      this.secretsInFlight = null;
    });

    return this.secretsInFlight;
  }

  private async loadSecret(
    paramName: string | undefined,
    fallback: string,
  ): Promise<string> {
    if (!paramName) {
      return fallback;
    }
    const res = await this.ssm.send(
      new GetParameterCommand({ Name: paramName, WithDecryption: true }),
    );
    return res.Parameter?.Value ?? fallback;
  }

  async encryptSaveToken(
    rawToken: string,
    capsuleId: string,
    memberId: string,
  ): Promise<string> {
    if (this.kmsKeyArn) {
      const out = await this.kms.send(
        new EncryptCommand({
          KeyId: this.kmsKeyArn,
          Plaintext: Buffer.from(rawToken, 'utf8'),
          EncryptionContext: { capsuleId, memberId },
        }),
      );
      if (!out.CiphertextBlob) {
        throw new Error('KMS EncryptCommand returned empty CiphertextBlob');
      }
      return Buffer.from(out.CiphertextBlob).toString('base64');
    }

    // Local dev authenticated encryption fallback using AES-256-GCM + context AAD
    const { sessionSigningSecret } = await this.getSecrets();
    const key = createHash('sha256').update(sessionSigningSecret).digest();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from(`${capsuleId}:${memberId}`, 'utf8'));
    const encrypted = Buffer.concat([
      cipher.update(rawToken, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return `local$${iv.toString('base64url')}$${tag.toString('base64url')}$${encrypted.toString('base64url')}`;
  }

  async decryptSaveToken(
    ciphertext: string,
    capsuleId: string,
    memberId: string,
  ): Promise<string> {
    if (!ciphertext.startsWith('local$') && this.kmsKeyArn) {
      const out = await this.kms.send(
        new DecryptCommand({
          KeyId: this.kmsKeyArn,
          CiphertextBlob: Buffer.from(ciphertext, 'base64'),
          EncryptionContext: { capsuleId, memberId },
        }),
      );
      if (!out.Plaintext) {
        throw new Error('KMS DecryptCommand returned empty Plaintext');
      }
      return Buffer.from(out.Plaintext).toString('utf8');
    }

    const parts = ciphertext.split('$');
    if (parts.length !== 4 || parts[0] !== 'local') {
      throw new Error('Invalid local encrypted save token format');
    }
    const { sessionSigningSecret } = await this.getSecrets();
    const key = createHash('sha256').update(sessionSigningSecret).digest();
    const iv = Buffer.from(parts[1]!, 'base64url');
    const tag = Buffer.from(parts[2]!, 'base64url');
    const data = Buffer.from(parts[3]!, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(`${capsuleId}:${memberId}`, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  }

  async sendEmail(to: string, subject: string, html: string): Promise<void> {
    if (process.env.NODE_ENV !== 'production') {
      if (this.devOutbox.length >= 100) {
        this.devOutbox.shift();
      }
      this.devOutbox.push({ to, subject, html, sentAt: Date.now() });
      return;
    }

    await this.ses.send(
      new SendEmailCommand({
        Source: this.sesFromEmail,
        Destination: { ToAddresses: [to] },
        Message: {
          Subject: { Data: subject, Charset: 'UTF-8' },
          Body: { Html: { Data: html, Charset: 'UTF-8' } },
        },
      }),
    );
  }
}
