import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cdk from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import * as cr from 'aws-cdk-lib/custom-resources';
import type { Construct } from 'constructs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '../..');

export const WEB_FN_NAME = 'festive-capsule-api';
export const WORKER_FN_NAME = 'festive-capsule-worker';
export const SCHEDULER_ROLE_NAME = 'festive-capsule-scheduler-role';
export const SCHEDULE_GROUP_NAME = 'festive-capsules-schedules';

export interface CapsuleStackProps extends cdk.StackProps {
  sesFromEmail: string;
  apiBundlePath?: string;
  frontendDistPath?: string;
  includeLocalCors?: boolean;
  productionRetain?: boolean;
  allowMissingFrontendDist?: boolean;
  enableCloudFront?: boolean;
}

export class CapsuleStack extends cdk.Stack {
  public readonly distribution?: cloudfront.Distribution;
  public readonly table: dynamodb.Table;
  public readonly mediaBucket: s3.Bucket;
  public readonly codeBucket: s3.Bucket;
  public readonly frontendBucket?: s3.Bucket;
  public readonly appOriginUrl: string;

  constructor(scope: Construct, id: string, props: CapsuleStackProps) {
    super(scope, id, props);

    const accountId = props.env?.account ?? '385723259321';
    const region = props.env?.region ?? 'ap-southeast-2';
    const enableCloudFront = props.enableCloudFront === true;

    const workerFnArn = `arn:aws:lambda:${region}:${accountId}:function:${WORKER_FN_NAME}`;
    const schedulerRoleArn = `arn:aws:iam::${accountId}:role/${SCHEDULER_ROLE_NAME}`;
    const sessionSecretParamName = '/festive-capsule/session-secret';
    const ipPepperParamName = '/festive-capsule/ip-pepper';
    const appOriginParamName = '/festive-capsule/app-origin';

    const removalPolicy = props.productionRetain
      ? cdk.RemovalPolicy.RETAIN
      : cdk.RemovalPolicy.DESTROY;
    const autoDeleteObjects = !props.productionRetain;

    // 1. Single-Region KMS CMK (ap-southeast-2)
    const capsuleKey = new kms.Key(this, 'CapsuleKey', {
      description: 'Festive Time Capsule S3 Media & Save-Token CMK',
      enableKeyRotation: true,
      removalPolicy,
    });

    // 2. DynamoDB Single-Table (AWS-owned encryption to preserve KMS Free-Tier quota)
    this.table = new dynamodb.Table(this, 'FestiveCapsulesTable', {
      tableName: 'FestiveCapsulesTable',
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      encryption: dynamodb.TableEncryption.DEFAULT,
      ...(props.productionRetain
        ? { pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true } }
        : {}),
      removalPolicy,
    });

    // 3. S3 Buckets (All BLOCK_ALL + enforceSSL)
    this.mediaBucket = new s3.Bucket(this, 'MediaBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      versioned: false,
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: capsuleKey,
      bucketKeyEnabled: true,
      removalPolicy,
      autoDeleteObjects,
      lifecycleRules: [
        {
          id: 'ExpireStagingObjects',
          prefix: 'staging/',
          expiration: cdk.Duration.days(1),
        },
        {
          id: 'AbortIncompleteMultipart',
          abortIncompleteMultipartUploadAfter: cdk.Duration.days(1),
        },
      ],
    });

    this.codeBucket = new s3.Bucket(this, 'CodeBucket', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      versioned: true,
      removalPolicy,
      autoDeleteObjects,
    });

    this.codeBucket.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: 'AllowLambdaWebFunctionReadCode',
        principals: [new iam.ServicePrincipal('lambda.amazonaws.com')],
        actions: ['s3:GetObject', 's3:GetObjectVersion'],
        resources: [this.codeBucket.arnForObjects('*')],
        conditions: {
          StringEquals: { 'aws:SourceAccount': accountId },
          ArnLike: {
            'aws:SourceArn': `arn:aws:lambda:${region}:${accountId}:web-function/*`,
          },
        },
      }),
    );

    if (enableCloudFront) {
      this.frontendBucket = new s3.Bucket(this, 'FrontendBucket', {
        blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
        enforceSSL: true,
        removalPolicy,
        autoDeleteObjects,
      });
    }

    const apiBundlePath =
      props.apiBundlePath ??
      resolve(REPO_ROOT, 'apps', 'api', 'dist-bundle', 'api-bundle.zip');

    const codeDeployment = new s3deploy.BucketDeployment(this, 'ApiCodeDeployment', {
      destinationBucket: this.codeBucket,
      sources: [s3deploy.Source.asset(apiBundlePath)],
      extract: false,
      prune: false,
      memoryLimit: 1024,
      ephemeralStorageSize: cdk.Size.mebibytes(1024),
    });

    // 4. SSM Secret Parameter ARNs (provisioned out-of-band as SecureString; never stored plaintext in CFN)
    const sessionSecretParamArn = `arn:aws:ssm:${region}:${accountId}:parameter${sessionSecretParamName}`;
    const ipPepperParamArn = `arn:aws:ssm:${region}:${accountId}:parameter${ipPepperParamName}`;

    // 5. EventBridge ScheduleGroup + IAM Roles
    const scheduleGroup = new scheduler.CfnScheduleGroup(this, 'ScheduleGroup', {
      name: SCHEDULE_GROUP_NAME,
    });

    const schedulerRole = new iam.Role(this, 'SchedulerRole', {
      roleName: SCHEDULER_ROLE_NAME,
      assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com', {
        conditions: {
          StringEquals: { 'aws:SourceAccount': accountId },
          ArnLike: { 'aws:SourceArn': scheduleGroup.attrArn },
        },
      }),
    });
    schedulerRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['lambda:InvokeFunction'],
        resources: [workerFnArn],
      }),
    );

    const webRole = new iam.Role(this, 'WebFunctionRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          'service-role/AWSLambdaBasicExecutionRole',
        ),
      ],
    });

    webRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'dynamodb:GetItem',
          'dynamodb:PutItem',
          'dynamodb:UpdateItem',
          'dynamodb:DeleteItem',
          'dynamodb:BatchGetItem',
          'dynamodb:Query',
          'dynamodb:ConditionCheckItem',
          'dynamodb:DescribeTable',
        ],
        resources: [this.table.tableArn],
      }),
    );

    webRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          's3:PutObject',
          's3:GetObject',
          's3:DeleteObject',
          's3:AbortMultipartUpload',
          's3:ListMultipartUploadParts',
        ],
        resources: [this.mediaBucket.arnForObjects('*')],
      }),
    );
    webRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['s3:ListBucket'],
        resources: [this.mediaBucket.bucketArn],
      }),
    );

    const webKmsStmt = new iam.PolicyStatement({
      actions: [
        'kms:Encrypt',
        'kms:Decrypt',
        'kms:GenerateDataKey*',
        'kms:DescribeKey',
      ],
      resources: [capsuleKey.keyArn],
    });
    webRole.addToPolicy(webKmsStmt);
    capsuleKey.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: [new iam.ArnPrincipal(webRole.roleArn)],
        actions: [
          'kms:Encrypt',
          'kms:Decrypt',
          'kms:GenerateDataKey*',
          'kms:DescribeKey',
        ],
        resources: ['*'],
      }),
    );

    webRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'scheduler:CreateSchedule',
          'scheduler:UpdateSchedule',
          'scheduler:DeleteSchedule',
          'scheduler:GetSchedule',
        ],
        resources: [
          `arn:aws:scheduler:${region}:${accountId}:schedule/${SCHEDULE_GROUP_NAME}/*`,
        ],
      }),
    );
    webRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['iam:PassRole'],
        resources: [schedulerRoleArn],
        conditions: {
          StringEquals: { 'iam:PassedToService': 'scheduler.amazonaws.com' },
        },
      }),
    );
    webRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter'],
        resources: [
          sessionSecretParamArn,
          ipPepperParamArn,
          `arn:aws:ssm:${region}:${accountId}:parameter${appOriginParamName}`,
        ],
      }),
    );

    // 6. Lambda Web Function + Revision + Endpoint (Bare string FunctionName!)
    const webFunction = new lambda.CfnWebFunction(this, 'WebFunction', {
      functionName: WEB_FN_NAME,
    });

    const webRevision = new lambda.CfnWebFunctionRevision(
      this,
      'WebFunctionRevision',
      {
        functionName: WEB_FN_NAME,
        description: 'Festive Time Capsule NestJS API Revision',
        buildConfig: {
          codeConfig: {
            s3Object: {
              bucket: this.codeBucket.bucketName,
              key: cdk.Fn.select(0, codeDeployment.objectKeys),
              versionId: cdk.Fn.select(0, codeDeployment.objectVersionIds),
            },
          },
          runtimeConfig: {
            runtime: 'nodejs24.x',
          },
        },
        serviceConfig: {
          executionRoleArn: webRole.roleArn,
          timeoutSeconds: 900,
          maxConcurrencyPerEnvironment: 64,
          environmentVariables: {
            NODE_ENV: 'production',
            TABLE_NAME: this.table.tableName,
            MEDIA_BUCKET: this.mediaBucket.bucketName,
            KMS_KEY_ARN: capsuleKey.keyArn,
            SCHEDULE_GROUP_NAME,
            SCHEDULER_ROLE_ARN: schedulerRoleArn,
            WORKER_FN_ARN: workerFnArn,
            SES_FROM_EMAIL: props.sesFromEmail,
            SESSION_SIGNING_SECRET_PARAM: sessionSecretParamName,
            IP_PEPPER_PARAM: ipPepperParamName,
            APP_ORIGIN_PARAM: appOriginParamName,
            ENABLE_LOCAL_SCHEDULER: 'false',
            ...(enableCloudFront
              ? {}
              : {
                  SERVE_STATIC_SPA: 'true',
                  TRUST_XFF_RIGHTMOST: 'true',
                }),
          },
        },
      },
    );
    webRevision.node.addDependency(webFunction);
    webRevision.node.addDependency(codeDeployment);
    if (this.codeBucket.policy) {
      webRevision.node.addDependency(this.codeBucket.policy);
    }

    const webEndpoint = new lambda.CfnWebFunctionEndpoint(
      this,
      'WebFunctionEndpoint',
      {
        functionName: WEB_FN_NAME,
        endpointName: 'default',
        endpointType: 'HomeRegion',
        authType: enableCloudFront ? 'IamAuth' : 'ApplicationManaged',
        revisionWeights: [
          {
            revisionId: webRevision.attrRevisionId,
            weight: 100,
          },
        ],
      },
    );
    webEndpoint.node.addDependency(webFunction);
    webEndpoint.node.addDependency(webRevision);

    let appOriginDependency: Construct = webEndpoint;
    this.appOriginUrl = `https://${webEndpoint.attrDomainName}`;

    // 7. Optional CloudFront Distribution (disabled by default on unverified Free Plan accounts)
    if (enableCloudFront && this.frontendBucket) {
      const responseHeadersPolicy = new cloudfront.ResponseHeadersPolicy(
        this,
        'SecurityHeadersPolicy',
        {
          securityHeadersBehavior: {
            strictTransportSecurity: {
              accessControlMaxAge: cdk.Duration.days(365),
              includeSubdomains: true,
              preload: true,
              override: true,
            },
            contentTypeOptions: { override: true },
            frameOptions: {
              frameOption: cloudfront.HeadersFrameOption.DENY,
              override: true,
            },
            referrerPolicy: {
              referrerPolicy: cloudfront.HeadersReferrerPolicy.NO_REFERRER,
              override: true,
            },
            contentSecurityPolicy: {
              contentSecurityPolicy: [
                "default-src 'self'",
                "script-src 'self'",
                "style-src 'self' 'unsafe-inline'",
                "worker-src 'self' blob:",
                `img-src 'self' data: blob: https://${this.mediaBucket.bucketRegionalDomainName}`,
                `media-src 'self' blob: https://${this.mediaBucket.bucketRegionalDomainName}`,
                `connect-src 'self' https://${this.mediaBucket.bucketRegionalDomainName}`,
                "object-src 'none'",
                "frame-ancestors 'none'",
                "base-uri 'self'",
              ].join('; '),
              override: true,
            },
          },
        },
      );

      const spaRewriteFn = new cloudfront.Function(this, 'SpaRewriteFunction', {
        code: cloudfront.FunctionCode.fromFile({
          filePath: resolve(__dirname, 'cf-spa-rewrite.js'),
        }),
        runtime: cloudfront.FunctionRuntime.JS_2_0,
      });

      const lambdaOac = new cloudfront.CfnOriginAccessControl(
        this,
        'WebFunctionOac',
        {
          originAccessControlConfig: {
            name: 'festive-capsule-web-oac',
            originAccessControlOriginType: 'lambda',
            signingProtocol: 'sigv4',
            signingBehavior: 'always-amz-auth',
          },
        },
      );

      const webOrigin = new origins.HttpOrigin(webEndpoint.attrDomainName, {
        protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
        readTimeout: cdk.Duration.seconds(60),
      });

      const apiOriginRequestPolicy = new cloudfront.OriginRequestPolicy(
        this,
        'ApiOriginRequestPolicy',
        {
          comment:
            'Forward viewer cookies, query strings, CORS/CSRF/SSE headers, and CloudFront-Viewer-Address (excluding Host)',
          cookieBehavior: cloudfront.OriginRequestCookieBehavior.all(),
          queryStringBehavior: cloudfront.OriginRequestQueryStringBehavior.all(),
          headerBehavior: cloudfront.OriginRequestHeaderBehavior.allowList(
            'CloudFront-Viewer-Address',
            'Origin',
            'Referer',
            'Accept',
            'Content-Type',
            'Last-Event-ID',
            'X-Capsule-Client',
            'Cache-Control',
          ),
        },
      );

      this.distribution = new cloudfront.Distribution(this, 'Distribution', {
        defaultRootObject: 'index.html',
        defaultBehavior: {
          origin: origins.S3BucketOrigin.withOriginAccessControl(
            this.frontendBucket,
          ),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
          compress: true,
          responseHeadersPolicy,
          functionAssociations: [
            {
              function: spaRewriteFn,
              eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
            },
          ],
        },
        additionalBehaviors: {
          '/api/*/events': {
            origin: webOrigin,
            allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD_OPTIONS,
            viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
            cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
            originRequestPolicy: apiOriginRequestPolicy,
            responseHeadersPolicy,
            compress: false,
          },
          '/api/*': {
            origin: webOrigin,
            allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
            viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
            cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
            originRequestPolicy: apiOriginRequestPolicy,
            responseHeadersPolicy,
            compress: true,
          },
        },
      });

      const cfnDist = this.distribution.node
        .defaultChild as cloudfront.CfnDistribution;
      cfnDist.addPropertyOverride(
        'DistributionConfig.Origins.1.OriginAccessControlId',
        lambdaOac.attrId,
      );

      new cdk.CfnResource(this, 'WebFunctionResourcePolicy', {
        type: 'AWS::Lambda::ResourcePolicy',
        properties: {
          ResourceArn: webFunction.attrFunctionArn,
          PolicyDocument: {
            Version: '2012-10-17',
            Statement: [
              {
                Sid: 'AllowCloudFrontInvokeWebEndpoint',
                Effect: 'Allow',
                Principal: { Service: 'cloudfront.amazonaws.com' },
                Action: 'lambda:InvokeWebFunctionEndpoint',
                Resource: webEndpoint.attrEndpointArn,
                Condition: {
                  StringEquals: { 'aws:SourceAccount': accountId },
                  ArnLike: {
                    'aws:SourceArn': `arn:aws:cloudfront::${accountId}:distribution/${this.distribution.distributionId}`,
                  },
                },
              },
            ],
          },
        },
      });

      this.appOriginUrl = `https://${this.distribution.distributionDomainName}`;
      appOriginDependency = this.distribution;
    }

    const corsAllowedOrigins = [
      this.appOriginUrl,
      ...(props.includeLocalCors ? ['http://localhost:5173'] : []),
    ];

    // Post-endpoint/distribution S3 Media CORS (avoids circular dependency)
    const putCors = new cr.AwsCustomResource(this, 'MediaBucketCors', {
      installLatestAwsSdk: false,
      onCreate: {
        service: 'S3',
        action: 'putBucketCors',
        parameters: {
          Bucket: this.mediaBucket.bucketName,
          CORSConfiguration: {
            CORSRules: [
              {
                AllowedMethods: ['GET', 'PUT', 'HEAD'],
                AllowedOrigins: corsAllowedOrigins,
                AllowedHeaders: ['*'],
                ExposeHeaders: ['ETag', 'x-amz-request-id', 'x-amz-id-2'],
                MaxAgeSeconds: 3600,
              },
            ],
          },
        },
        physicalResourceId: cr.PhysicalResourceId.of('MediaBucketCorsConfig'),
      },
      onUpdate: {
        service: 'S3',
        action: 'putBucketCors',
        parameters: {
          Bucket: this.mediaBucket.bucketName,
          CORSConfiguration: {
            CORSRules: [
              {
                AllowedMethods: ['GET', 'PUT', 'HEAD'],
                AllowedOrigins: corsAllowedOrigins,
                AllowedHeaders: ['*'],
                ExposeHeaders: ['ETag', 'x-amz-request-id', 'x-amz-id-2'],
                MaxAgeSeconds: 3600,
              },
            ],
          },
        },
        physicalResourceId: cr.PhysicalResourceId.of('MediaBucketCorsConfig'),
      },
      policy: cr.AwsCustomResourcePolicy.fromStatements([
        new iam.PolicyStatement({
          actions: ['s3:PutBucketCors'],
          resources: [this.mediaBucket.bucketArn],
        }),
      ]),
    });
    putCors.node.addDependency(appOriginDependency);

    // Post-endpoint/distribution SSM APP_ORIGIN parameter
    const putAppOrigin = new cr.AwsCustomResource(this, 'AppOriginParameter', {
      installLatestAwsSdk: false,
      onCreate: {
        service: 'SSM',
        action: 'putParameter',
        parameters: {
          Name: appOriginParamName,
          Type: 'String',
          Value: this.appOriginUrl,
          Overwrite: true,
        },
        physicalResourceId: cr.PhysicalResourceId.of('AppOriginSsmParam'),
      },
      onUpdate: {
        service: 'SSM',
        action: 'putParameter',
        parameters: {
          Name: appOriginParamName,
          Type: 'String',
          Value: this.appOriginUrl,
          Overwrite: true,
        },
        physicalResourceId: cr.PhysicalResourceId.of('AppOriginSsmParam'),
      },
      onDelete: {
        service: 'SSM',
        action: 'deleteParameter',
        parameters: {
          Name: appOriginParamName,
        },
        ignoreErrorCodesMatching: 'ParameterNotFound',
      },
      policy: cr.AwsCustomResourcePolicy.fromStatements([
        new iam.PolicyStatement({
          actions: ['ssm:PutParameter', 'ssm:DeleteParameter'],
          resources: [
            `arn:aws:ssm:${region}:${accountId}:parameter${appOriginParamName}`,
          ],
        }),
      ]),
    });
    putAppOrigin.node.addDependency(appOriginDependency);

    // 8. Worker Lambda (nodejs24.x, arm64)
    const workerRole = new iam.Role(this, 'WorkerRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          'service-role/AWSLambdaBasicExecutionRole',
        ),
      ],
    });

    workerRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'dynamodb:GetItem',
          'dynamodb:PutItem',
          'dynamodb:UpdateItem',
          'dynamodb:Query',
          'dynamodb:ConditionCheckItem',
        ],
        resources: [this.table.tableArn],
      }),
    );

    const workerKmsStmt = new iam.PolicyStatement({
      actions: ['kms:Decrypt', 'kms:GenerateDataKey*', 'kms:DescribeKey'],
      resources: [capsuleKey.keyArn],
    });
    workerRole.addToPolicy(workerKmsStmt);
    capsuleKey.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: [new iam.ArnPrincipal(workerRole.roleArn)],
        actions: ['kms:Decrypt', 'kms:GenerateDataKey*', 'kms:DescribeKey'],
        resources: ['*'],
      }),
    );

    workerRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['scheduler:CreateSchedule', 'scheduler:UpdateSchedule'],
        resources: [
          `arn:aws:scheduler:${region}:${accountId}:schedule/${SCHEDULE_GROUP_NAME}/*`,
        ],
      }),
    );
    workerRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['iam:PassRole'],
        resources: [schedulerRoleArn],
        conditions: {
          StringEquals: { 'iam:PassedToService': 'scheduler.amazonaws.com' },
        },
      }),
    );
    workerRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ses:SendEmail'],
        resources: ['*'],
        conditions: {
          StringEquals: { 'ses:FromAddress': props.sesFromEmail },
        },
      }),
    );

    const workerDlq = new sqs.Queue(this, 'WorkerDlq', {
      retentionPeriod: cdk.Duration.days(14),
      encryption: sqs.QueueEncryption.SQS_MANAGED,
      removalPolicy,
    });

    const workerLogGroup = new logs.LogGroup(this, 'WorkerLogGroup', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy,
    });

    new nodejs.NodejsFunction(this, 'WorkerFn', {
      functionName: WORKER_FN_NAME,
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      timeout: cdk.Duration.minutes(5),
      memorySize: 256,
      role: workerRole,
      logGroup: workerLogGroup,
      deadLetterQueueEnabled: true,
      deadLetterQueue: workerDlq,
      entry: resolve(REPO_ROOT, 'apps', 'worker', 'src', 'handler.ts'),
      handler: 'handler',
      bundling: {
        format: nodejs.OutputFormat.ESM,
        target: 'node24',
        mainFields: ['module', 'main'],
        banner:
          "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
      },
      environment: {
        TABLE_NAME: this.table.tableName,
        KMS_KEY_ARN: capsuleKey.keyArn,
        SCHEDULE_GROUP_NAME,
        SCHEDULER_ROLE_ARN: schedulerRoleArn,
        WORKER_FN_ARN: workerFnArn,
        SES_FROM_EMAIL: props.sesFromEmail,
        APP_BASE_URL: this.appOriginUrl,
      },
    });

    if (enableCloudFront && this.frontendBucket && this.distribution) {
      const frontendDistPath =
        props.frontendDistPath ?? resolve(REPO_ROOT, 'apps', 'web', 'dist');
      if (!existsSync(frontendDistPath)) {
        if (!props.allowMissingFrontendDist) {
          throw new Error(
            `Frontend build output not found at ${frontendDistPath}. Run "npm run build:web" first.`,
          );
        }
      } else {
        new s3deploy.BucketDeployment(this, 'FrontendDeployment', {
          destinationBucket: this.frontendBucket,
          sources: [s3deploy.Source.asset(frontendDistPath)],
          distribution: this.distribution,
          distributionPaths: ['/*'],
        });
      }

      new cdk.CfnOutput(this, 'CloudFrontUrl', {
        value: `https://${this.distribution.distributionDomainName}`,
      });
    }

    new cdk.CfnOutput(this, 'AppUrl', {
      value: this.appOriginUrl,
    });
    new cdk.CfnOutput(this, 'MediaBucketName', {
      value: this.mediaBucket.bucketName,
    });
    new cdk.CfnOutput(this, 'TableName', {
      value: this.table.tableName,
    });
  }
}
