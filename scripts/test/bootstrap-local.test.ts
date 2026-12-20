import {
  DescribeTableCommand,
  DescribeTimeToLiveCommand,
  DynamoDBClient,
} from '@aws-sdk/client-dynamodb';
import {
  GetBucketCorsCommand,
  GetBucketLifecycleConfigurationCommand,
  HeadBucketCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { describe, expect, it } from 'vitest';
import { bootstrapLocal } from '../bootstrap-local.js';

const region = process.env.AWS_REGION ?? 'ap-southeast-2';
const dynamodbEndpoint = process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000';
const s3Endpoint = process.env.S3_ENDPOINT ?? 'http://localhost:4566';
const credentials = {
  accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test',
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test',
};

describe('local Docker DynamoDB & S3 bootstrap', () => {
  it('idempotently provisions FestiveCapsulesTable (with TTL) and MediaBucket (with ETag CORS + lifecycle)', async () => {
    const { tableName, mediaBucket } = await bootstrapLocal();
    // Run a second time to verify idempotency
    await expect(bootstrapLocal()).resolves.toEqual({ tableName, mediaBucket });

    const ddb = new DynamoDBClient({ region, endpoint: dynamodbEndpoint, credentials });
    const tableDesc = await ddb.send(new DescribeTableCommand({ TableName: tableName }));
    expect(tableDesc.Table?.KeySchema).toEqual([
      { AttributeName: 'PK', KeyType: 'HASH' },
      { AttributeName: 'SK', KeyType: 'RANGE' },
    ]);

    const ttlDesc = await ddb.send(new DescribeTimeToLiveCommand({ TableName: tableName }));
    expect(ttlDesc.TimeToLiveDescription?.AttributeName).toBe('ttl');
    expect(['ENABLED', 'ENABLING']).toContain(
      ttlDesc.TimeToLiveDescription?.TimeToLiveStatus,
    );

    const s3 = new S3Client({
      region,
      endpoint: s3Endpoint,
      forcePathStyle: true,
      credentials,
    });
    await expect(s3.send(new HeadBucketCommand({ Bucket: mediaBucket }))).resolves.toBeDefined();

    const cors = await s3.send(new GetBucketCorsCommand({ Bucket: mediaBucket }));
    expect(cors.CORSRules?.[0]?.ExposeHeaders).toContain('ETag');
    expect(cors.CORSRules?.[0]?.AllowedMethods).toEqual(
      expect.arrayContaining(['GET', 'PUT', 'HEAD']),
    );

    const lifecycle = await s3.send(
      new GetBucketLifecycleConfigurationCommand({ Bucket: mediaBucket }),
    );
    expect(lifecycle.Rules?.some((r) => r.Filter?.Prefix === 'staging/' && r.Expiration?.Days === 1)).toBe(
      true,
    );
    expect(
      lifecycle.Rules?.some((r) => r.AbortIncompleteMultipartUpload?.DaysAfterInitiation === 1),
    ).toBe(true);
  });
});
