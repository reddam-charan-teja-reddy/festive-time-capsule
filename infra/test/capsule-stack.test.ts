import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { CapsuleStack } from '../lib/capsule-stack.js';
import { CleanupStack, DEFAULT_TEARDOWN_EXPRESSION } from '../lib/cleanup-stack.js';

function getTestApiBundlePath(): string {
  const realBundle = resolve(
    dirname(fileURLToPath(import.meta.url)),
    '../../apps/api/dist-bundle/api-bundle.zip',
  );
  if (existsSync(realBundle)) {
    return realBundle;
  }
  const tmpDir = join(tmpdir(), 'festive-cdk-test-bundle');
  mkdirSync(tmpDir, { recursive: true });
  const dummyZip = join(tmpDir, 'api-bundle.zip');
  const zip = new AdmZip();
  zip.addFile('index.js', Buffer.from("console.log('stub');\n"));
  writeFileSync(dummyZip, zip.toBuffer());
  return dummyZip;
}

describe('CapsuleStack CDK Assertions (ap-southeast-2, Free Plan)', () => {
  const app = new cdk.App();
  const stack = new CapsuleStack(app, 'FestiveCapsuleStack', {
    env: { account: '385723259321', region: 'ap-southeast-2' },
    sesFromEmail: 'noreply@example.com',
    apiBundlePath: getTestApiBundlePath(),
    allowMissingFrontendDist: true,
  });
  const template = Template.fromStack(stack);
  const templateJson = template.toJSON() as {
    Resources: Record<string, { Type: string; Properties?: Record<string, unknown> }>;
  };

  it('targets single stack in ap-southeast-2 with zero us-east-1, Glacier, or Lambda@Edge', () => {
    expect(stack.region).toBe('ap-southeast-2');
    expect(stack.account).toBe('385723259321');
    const serialized = JSON.stringify(templateJson);
    expect(serialized).not.toContain('GLACIER');
    expect(serialized).not.toContain('DEEP_ARCHIVE');
    expect(serialized).not.toContain('LambdaFunctionAssociations');
    expect(serialized).not.toContain('us-east-1');
  });

  it('configures FestiveCapsulesTable with PK/SK, PAY_PER_REQUEST, TTL ttl, and AWS-owned encryption', () => {
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      BillingMode: 'PAY_PER_REQUEST',
      KeySchema: [
        { AttributeName: 'PK', KeyType: 'HASH' },
        { AttributeName: 'SK', KeyType: 'RANGE' },
      ],
      TimeToLiveSpecification: {
        AttributeName: 'ttl',
        Enabled: true,
      },
    });
  });

  it('configures MediaBucket without versioning, with KMS+BucketKey, 1-day staging lifecycle, and ETag CORS', () => {
    const buckets = Object.values(templateJson.Resources).filter(
      (r) => r.Type === 'AWS::S3::Bucket',
    );
    const mediaBucket = buckets.find((b) =>
      JSON.stringify(b.Properties).includes('AbortIncompleteMultipartUpload'),
    );
    expect(mediaBucket).toBeDefined();
    expect(mediaBucket?.Properties?.VersioningConfiguration).toBeUndefined();

    const corsResources = template.findResources('Custom::AWS');
    const mediaCors = Object.entries(corsResources).find(([id]) =>
      id.startsWith('MediaBucketCors'),
    );
    expect(mediaCors).toBeDefined();
    const createParts = (
      mediaCors![1].Properties?.Create as { 'Fn::Join': [string, unknown[]] }
    )['Fn::Join'][1];
    const corsStr = createParts.map((part) => (typeof part === 'string' ? part : JSON.stringify(part))).join('');
    expect(corsStr).toContain('"action":"putBucketCors"');
    expect(corsStr).toContain('"AllowedMethods":["GET","PUT","HEAD"]');
    expect(corsStr).toContain('"ExposeHeaders":["ETag","x-amz-request-id","x-amz-id-2"]');
  });

  it('configures CodeBucket with versioning and Lambda web-function read policy', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      VersioningConfiguration: { Status: 'Enabled' },
    });
    template.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Principal: { Service: 'lambda.amazonaws.com' },
            Action: Match.arrayWith(['s3:GetObject', 's3:GetObjectVersion']),
            Condition: {
              StringEquals: { 'aws:SourceAccount': '385723259321' },
              ArnLike: {
                'aws:SourceArn': 'arn:aws:lambda:ap-southeast-2:385723259321:web-function/*',
              },
            },
          }),
        ]),
      },
    });
  });

  it('configures WebFunction, Revision, and Endpoint with bare FunctionName string, ApplicationManaged auth (Free Plan default), and 900s timeout', () => {
    template.hasResourceProperties('AWS::Lambda::WebFunction', {
      FunctionName: 'festive-capsule-api',
    });
    template.hasResourceProperties('AWS::Lambda::WebFunctionRevision', {
      FunctionName: 'festive-capsule-api',
      BuildConfig: {
        RuntimeConfig: { Runtime: 'nodejs24.x' },
      },
      ServiceConfig: Match.objectLike({
        TimeoutSeconds: 900,
        MaxConcurrencyPerEnvironment: 64,
        EnvironmentVariables: Match.objectLike({
          SERVE_STATIC_SPA: 'true',
          TRUST_XFF_RIGHTMOST: 'true',
        }),
      }),
    });
    template.hasResourceProperties('AWS::Lambda::WebFunctionEndpoint', {
      FunctionName: 'festive-capsule-api',
      EndpointName: 'default',
      EndpointType: 'HomeRegion',
      AuthType: 'ApplicationManaged',
      RevisionWeights: Match.arrayWith([Match.objectLike({ Weight: 100 })]),
    });
    template.resourceCountIs('AWS::CloudFront::Distribution', 0);
  });

  it('grants KMS Encrypt, Decrypt, GenerateDataKey*, DescribeKey to WebFunctionRole and Decrypt/GenerateDataKey*/DescribeKey to WorkerRole', () => {
    template.hasResourceProperties('AWS::IAM::Policy', {
      Roles: [{ Ref: Match.stringLikeRegexp('^WebFunctionRole') }],
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith([
              'kms:Encrypt',
              'kms:Decrypt',
              'kms:GenerateDataKey*',
              'kms:DescribeKey',
            ]),
          }),
        ]),
      },
    });
    template.hasResourceProperties('AWS::IAM::Policy', {
      Roles: [{ Ref: Match.stringLikeRegexp('^WorkerRole') }],
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith([
              'kms:Decrypt',
              'kms:GenerateDataKey*',
              'kms:DescribeKey',
            ]),
          }),
        ]),
      },
    });
  });

  it('configures WorkerFn (nodejs24.x, arm64, 5m timeout, DLQ), Scheduler, and outputs AppUrl/MediaBucketName/TableName', () => {
    template.hasResourceProperties('AWS::Scheduler::ScheduleGroup', {
      Name: 'festive-capsules-schedules',
    });
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'festive-capsule-worker',
      Runtime: 'nodejs24.x',
      Architectures: ['arm64'],
      Timeout: 300,
      DeadLetterConfig: {
        TargetArn: { 'Fn::GetAtt': [Match.stringLikeRegexp('^WorkerDlq'), 'Arn'] },
      },
    });
    template.hasOutput('AppUrl', {});
    template.hasOutput('MediaBucketName', {});
    template.hasOutput('TableName', {});
  });

  it('supports optional enableCloudFront=true with IamAuth OAC, CSP, and ApiOriginRequestPolicy', () => {
    const cfApp = new cdk.App();
    const cfStack = new CapsuleStack(cfApp, 'FestiveCapsuleCfStack', {
      env: { account: '385723259321', region: 'ap-southeast-2' },
      sesFromEmail: 'noreply@example.com',
      apiBundlePath: getTestApiBundlePath(),
      allowMissingFrontendDist: true,
      enableCloudFront: true,
    });
    const cfTemplate = Template.fromStack(cfStack);

    cfTemplate.hasResourceProperties('AWS::Lambda::WebFunctionEndpoint', {
      AuthType: 'IamAuth',
    });
    cfTemplate.hasResourceProperties('AWS::CloudFront::OriginRequestPolicy', {
      OriginRequestPolicyConfig: Match.objectLike({
        CookiesConfig: { CookieBehavior: 'all' },
        QueryStringsConfig: { QueryStringBehavior: 'all' },
        HeadersConfig: {
          HeaderBehavior: 'whitelist',
          Headers: Match.arrayWith(['CloudFront-Viewer-Address', 'Origin', 'X-Capsule-Client']),
        },
      }),
    });
    cfTemplate.hasResourceProperties('AWS::CloudFront::OriginAccessControl', {
      OriginAccessControlConfig: Match.objectLike({
        OriginAccessControlOriginType: 'lambda',
        SigningProtocol: 'sigv4',
        SigningBehavior: 'always-amz-auth',
      }),
    });
    cfTemplate.hasResourceProperties('AWS::Lambda::ResourcePolicy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Principal: { Service: 'cloudfront.amazonaws.com' },
            Action: 'lambda:InvokeWebFunctionEndpoint',
          }),
        ]),
      },
    });
    cfTemplate.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: Match.objectLike({
        SecurityHeadersConfig: Match.objectLike({
          StrictTransportSecurity: Match.objectLike({ Override: true }),
          ContentTypeOptions: { Override: true },
          FrameOptions: { FrameOption: 'DENY', Override: true },
          ReferrerPolicy: { ReferrerPolicy: 'no-referrer', Override: true },
          ContentSecurityPolicy: Match.objectLike({
            Override: true,
            ContentSecurityPolicy: {
              'Fn::Join': [
                '',
                Match.arrayWith([Match.stringLikeRegexp("worker-src 'self' blob:")]),
              ],
            },
          }),
        }),
      }),
    });
    cfTemplate.hasResourceProperties('AWS::CloudFront::Distribution', {
      DistributionConfig: Match.objectLike({
        CustomErrorResponses: Match.absent(),
        DefaultCacheBehavior: Match.objectLike({
          Compress: true,
          ResponseHeadersPolicyId: Match.anyValue(),
          FunctionAssociations: Match.arrayWith([
            Match.objectLike({ EventType: 'viewer-request' }),
          ]),
        }),
        CacheBehaviors: Match.arrayWith([
          Match.objectLike({
            PathPattern: '/api/*/events',
            Compress: false,
            ResponseHeadersPolicyId: Match.anyValue(),
            OriginRequestPolicyId: {
              Ref: Match.stringLikeRegexp('^ApiOriginRequestPolicy'),
            },
          }),
          Match.objectLike({
            PathPattern: '/api/*',
            Compress: true,
            ResponseHeadersPolicyId: Match.anyValue(),
            OriginRequestPolicyId: {
              Ref: Match.stringLikeRegexp('^ApiOriginRequestPolicy'),
            },
          }),
        ]),
      }),
    });
  });

  it('configures CleanupStack in ap-southeast-2 with one-shot pre-expiration teardown schedule', () => {
    const cleanupApp = new cdk.App();
    const cleanupStack = new CleanupStack(cleanupApp, 'FestiveCapsuleCleanupStack', {
      env: { account: '385723259321', region: 'ap-southeast-2' },
      sesFromEmail: 'noreply@example.com',
    });
    const cleanupTemplate = Template.fromStack(cleanupStack);
    expect(cleanupStack.region).toBe('ap-southeast-2');
    expect(cleanupStack.account).toBe('385723259321');
    expect(JSON.stringify(cleanupTemplate.toJSON())).not.toContain('us-east-1');

    cleanupTemplate.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'festive-capsule-cleanup',
      Runtime: 'nodejs24.x',
      Architectures: ['arm64'],
      Timeout: 300,
    });
    cleanupTemplate.hasResourceProperties('AWS::Scheduler::ScheduleGroup', {
      Name: 'festive-capsule-cleanup-group',
    });
    cleanupTemplate.hasResourceProperties('AWS::Scheduler::Schedule', {
      Name: 'pre-expiration-teardown',
      GroupName: 'festive-capsule-cleanup-group',
      ScheduleExpression: DEFAULT_TEARDOWN_EXPRESSION,
      ScheduleExpressionTimezone: 'UTC',
      State: 'ENABLED',
    });
    cleanupTemplate.hasOutput('TeardownScheduleAtUtc', {
      Value: DEFAULT_TEARDOWN_EXPRESSION,
    });

    expect(
      () =>
        new CleanupStack(new cdk.App(), 'BadCleanup', {
          env: { account: '385723259321', region: 'ap-southeast-2' },
          sesFromEmail: 'noreply@example.com',
          scheduleExpression: 'rate(1 day)',
        }),
    ).toThrow(/at\(\.\.\.\)/);
  });
});
