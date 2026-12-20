import {
  CreateTableCommand,
  DeleteItemCommand,
  DescribeTableCommand,
  DescribeTimeToLiveCommand,
  DynamoDBClient,
  ScanCommand,
  UpdateTimeToLiveCommand,
} from '@aws-sdk/client-dynamodb';
import {
  CreateBucketCommand,
  HeadBucketCommand,
  PutBucketCorsCommand,
  PutBucketLifecycleConfigurationCommand,
  S3Client,
  type BucketLocationConstraint,
} from '@aws-sdk/client-s3';
import { resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export interface BootstrapLocalOptions {
  region?: string;
  dynamodbEndpoint?: string;
  s3Endpoint?: string;
  tableName?: string;
  mediaBucket?: string;
  allowedOrigins?: string[];
  resetRateLimits?: boolean;
}

function isErrorNamed(err: unknown, names: string[]): boolean {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return (
    (typeof e.name === 'string' && names.includes(e.name)) ||
    e.$metadata?.httpStatusCode === 404
  );
}

export async function bootstrapLocal(options: BootstrapLocalOptions = {}): Promise<{
  tableName: string;
  mediaBucket: string;
}> {
  const region = options.region ?? process.env.AWS_REGION ?? 'ap-southeast-2';
  const dynamodbEndpoint =
    options.dynamodbEndpoint ?? process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000';
  const s3Endpoint =
    options.s3Endpoint ?? process.env.S3_ENDPOINT ?? 'http://localhost:4566';
  const tableName =
    options.tableName ?? process.env.TABLE_NAME ?? 'FestiveCapsulesTable';
  const mediaBucket =
    options.mediaBucket ?? process.env.MEDIA_BUCKET ?? 'festive-capsule-media-local';

  const credentials = {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? 'test',
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? 'test',
  };

  const ddb = new DynamoDBClient({
    region,
    endpoint: dynamodbEndpoint,
    credentials,
  });

  const s3 = new S3Client({
    region,
    endpoint: s3Endpoint,
    forcePathStyle: true,
    credentials,
  });

  // 1. Ensure FestiveCapsulesTable exists
  let tableExists = false;
  try {
    await ddb.send(new DescribeTableCommand({ TableName: tableName }));
    tableExists = true;
  } catch (err) {
    if (!isErrorNamed(err, ['ResourceNotFoundException'])) {
      throw err;
    }
  }

  if (!tableExists) {
    await ddb.send(
      new CreateTableCommand({
        TableName: tableName,
        AttributeDefinitions: [
          { AttributeName: 'PK', AttributeType: 'S' },
          { AttributeName: 'SK', AttributeType: 'S' },
        ],
        KeySchema: [
          { AttributeName: 'PK', KeyType: 'HASH' },
          { AttributeName: 'SK', KeyType: 'RANGE' },
        ],
        BillingMode: 'PAY_PER_REQUEST',
      }),
    );
  }

  const ttlDesc = await ddb.send(
    new DescribeTimeToLiveCommand({ TableName: tableName }),
  );
  const ttlStatus = ttlDesc.TimeToLiveDescription?.TimeToLiveStatus;
  if (ttlStatus !== 'ENABLED' && ttlStatus !== 'ENABLING') {
    await ddb.send(
      new UpdateTimeToLiveCommand({
        TableName: tableName,
        TimeToLiveSpecification: {
          AttributeName: 'ttl',
          Enabled: true,
        },
      }),
    );
  }

  // 2. Ensure MediaBucket exists
  let bucketExists = false;
  try {
    await s3.send(new HeadBucketCommand({ Bucket: mediaBucket }));
    bucketExists = true;
  } catch (err) {
    if (!isErrorNamed(err, ['NotFound', 'NoSuchBucket'])) {
      throw err;
    }
  }

  if (!bucketExists) {
    await s3.send(
      new CreateBucketCommand({
        Bucket: mediaBucket,
        ...(region !== 'us-east-1'
          ? {
              CreateBucketConfiguration: {
                LocationConstraint: region as BucketLocationConstraint,
              },
            }
          : {}),
      }),
    );
  }

  const allowedOrigins = Array.from(
    new Set([
      ...(options.allowedOrigins ?? []),
      process.env.APP_ORIGIN ?? 'http://localhost:5173',
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'http://localhost:3000',
    ]),
  );

  // 3. Configure S3 CORS with ETag exposure for browser Multipart uploads
  await s3.send(
    new PutBucketCorsCommand({
      Bucket: mediaBucket,
      CORSConfiguration: {
        CORSRules: [
          {
            AllowedMethods: ['GET', 'PUT', 'HEAD'],
            AllowedOrigins: allowedOrigins,
            AllowedHeaders: ['*'],
            ExposeHeaders: ['ETag', 'x-amz-request-id', 'x-amz-id-2'],
            MaxAgeSeconds: 3600,
          },
        ],
      },
    }),
  );

  // 4. Configure 24h staging/ expiry and incomplete multipart upload cleanup
  await s3.send(
    new PutBucketLifecycleConfigurationCommand({
      Bucket: mediaBucket,
      LifecycleConfiguration: {
        Rules: [
          {
            ID: 'ExpireStagingObjects',
            Status: 'Enabled',
            Filter: { Prefix: 'staging/' },
            Expiration: { Days: 1 },
          },
          {
            ID: 'AbortIncompleteMultipart',
            Status: 'Enabled',
            Filter: { Prefix: '' },
            AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 },
          },
        ],
      },
    }),
  );

  const isLocalDdb =
    dynamodbEndpoint.includes('localhost') ||
    dynamodbEndpoint.includes('127.0.0.1') ||
    dynamodbEndpoint.includes('dynamodb-local');

  if (options.resetRateLimits && isLocalDdb) {
    let lastKey: Record<string, any> | undefined;
    do {
      const scan = await ddb.send(
        new ScanCommand({
          TableName: tableName,
          FilterExpression: 'begins_with(PK, :rl)',
          ExpressionAttributeValues: { ':rl': { S: 'RL#' } },
          ProjectionExpression: 'PK, SK',
          ...(lastKey ? { ExclusiveStartKey: lastKey } : {}),
        }),
      );
      for (const item of scan.Items ?? []) {
        if (item.PK && item.SK) {
          await ddb.send(
            new DeleteItemCommand({
              TableName: tableName,
              Key: { PK: item.PK, SK: item.SK },
            }),
          );
        }
      }
      lastKey = scan.LastEvaluatedKey as Record<string, any> | undefined;
    } while (lastKey);
  }

  return { tableName, mediaBucket };
}

function checkDirectExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) {
    return false;
  }
  const currentFile = resolvePath(fileURLToPath(import.meta.url));
  const invokedFile = resolvePath(entry);
  return process.platform === 'win32'
    ? currentFile.toLowerCase() === invokedFile.toLowerCase()
    : currentFile === invokedFile;
}

if (checkDirectExecution()) {
  const resetRateLimits = process.argv.includes('--reset-rl');
  bootstrapLocal({ resetRateLimits })
    .then(({ tableName, mediaBucket }) => {
      console.log(
        `[bootstrap-local] Ready: DynamoDB table=${tableName}, S3 bucket=${mediaBucket}`,
      );
    })
    .catch((err) => {
      console.error('[bootstrap-local] Failed:', err);
      process.exit(1);
    });
}
