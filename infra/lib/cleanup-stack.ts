import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import type { Construct } from 'constructs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export const CLEANUP_FN_NAME = 'festive-capsule-cleanup';
export const CLEANUP_SCHEDULE_GROUP_NAME = 'festive-capsule-cleanup-group';
export const DEFAULT_TEARDOWN_EXPRESSION = 'at(2027-06-01T09:00:00)';

export interface CleanupStackProps extends cdk.StackProps {
  sesFromEmail: string;
  notifyEmail?: string;
  targetStackName?: string;
  scheduleExpression?: string;
  appScheduleGroupName?: string;
}

export class CleanupStack extends cdk.Stack {
  public readonly cleanupFn: nodejs.NodejsFunction;
  public readonly teardownExpression: string;

  constructor(scope: Construct, id: string, props: CleanupStackProps) {
    super(scope, id, props);

    const accountId = props.env?.account ?? '385723259321';
    const region = props.env?.region ?? 'ap-southeast-2';
    const targetStackName = props.targetStackName ?? 'FestiveCapsuleStack';
    const selfStackName = this.stackName;
    const appScheduleGroupName =
      props.appScheduleGroupName ?? 'festive-capsules-schedules';
    this.teardownExpression =
      props.scheduleExpression ?? DEFAULT_TEARDOWN_EXPRESSION;

    if (!this.teardownExpression.startsWith('at(')) {
      throw new Error(
        `CleanupStack requires a one-shot EventBridge at(...) UTC expression; got ${this.teardownExpression}`,
      );
    }

    const cleanupLogGroup = new logs.LogGroup(this, 'CleanupLogGroup', {
      retention: logs.RetentionDays.ONE_MONTH,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    const cleanupRole = new iam.Role(this, 'CleanupRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          'service-role/AWSLambdaBasicExecutionRole',
        ),
      ],
    });

    // Scoped permissions required for CloudFormation DeleteStack across FestiveCapsuleStack & self-cleanup
    cleanupRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['cloudformation:DeleteStack', 'cloudformation:DescribeStacks'],
        resources: [
          `arn:aws:cloudformation:${region}:${accountId}:stack/${targetStackName}/*`,
          `arn:aws:cloudformation:${region}:${accountId}:stack/${selfStackName}/*`,
        ],
      }),
    );
    cleanupRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          's3:DeleteBucket',
          's3:DeleteBucketPolicy',
          's3:GetBucketPolicy',
          's3:PutBucketPolicy',
          's3:ListBucket',
          's3:ListBucketVersions',
          's3:DeleteObject',
          's3:DeleteObjectVersion',
          's3:GetBucketLocation',
          's3:GetBucketVersioning',
        ],
        resources: [
          'arn:aws:s3:::festivecapsulestack-*',
          'arn:aws:s3:::festivecapsulestack-*/*',
        ],
      }),
    );
    cleanupRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:DeleteTable', 'dynamodb:DescribeTable'],
        resources: [
          `arn:aws:dynamodb:${region}:${accountId}:table/FestiveCapsulesTable`,
        ],
      }),
    );
    cleanupRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'kms:ScheduleKeyDeletion',
          'kms:DescribeKey',
          'kms:GetKeyPolicy',
          'kms:ListResourceTags',
        ],
        resources: [`arn:aws:kms:${region}:${accountId}:key/*`],
      }),
    );
    cleanupRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'lambda:DeleteFunction',
          'lambda:GetFunction',
          'lambda:InvokeFunction',
          'lambda:DeleteLayerVersion',
          'lambda:GetLayerVersion',
          'lambda:DeleteWebFunction',
          'lambda:DeleteWebFunctionRevision',
          'lambda:DeleteWebFunctionEndpoint',
          'lambda:GetWebFunction',
          'lambda:GetWebFunctionRevision',
          'lambda:GetWebFunctionEndpoint',
          'lambda:ListWebFunctionRevisions',
          'lambda:ListWebFunctionEndpoints',
          'lambda:DeletePermission',
          'lambda:RemovePermission',
        ],
        resources: [
          `arn:aws:lambda:${region}:${accountId}:function:festive-capsule-*`,
          `arn:aws:lambda:${region}:${accountId}:function:FestiveCapsuleStack-*`,
          `arn:aws:lambda:${region}:${accountId}:function:FestiveCapsuleCleanupStack-*`,
          `arn:aws:lambda:${region}:${accountId}:layer:ApiCodeDeployment*:*`,
          `arn:aws:lambda:${region}:${accountId}:web-function:festive-capsule-api`,
          `arn:aws:lambda:${region}:${accountId}:web-function:festive-capsule-api/*`,
        ],
      }),
    );
    cleanupRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'scheduler:DeleteScheduleGroup',
          'scheduler:GetScheduleGroup',
          'scheduler:ListSchedules',
          'scheduler:DeleteSchedule',
          'scheduler:GetSchedule',
        ],
        resources: ['*'],
      }),
    );
    cleanupRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'iam:DeleteRole',
          'iam:GetRole',
          'iam:DeleteRolePolicy',
          'iam:DetachRolePolicy',
          'iam:GetRolePolicy',
          'iam:ListRolePolicies',
          'iam:ListAttachedRolePolicies',
          'iam:ListInstanceProfilesForRole',
        ],
        resources: [
          `arn:aws:iam::${accountId}:role/festive-capsule-*`,
          `arn:aws:iam::${accountId}:role/FestiveCapsuleStack-*`,
          `arn:aws:iam::${accountId}:role/FestiveCapsuleCleanupStack-*`,
        ],
      }),
    );
    cleanupRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['sqs:DeleteQueue', 'sqs:GetQueueAttributes', 'sqs:GetQueueUrl'],
        resources: [`arn:aws:sqs:${region}:${accountId}:FestiveCapsuleStack-*`],
      }),
    );
    cleanupRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['logs:DeleteLogGroup', 'logs:DescribeLogGroups'],
        resources: [`arn:aws:logs:${region}:${accountId}:log-group:*`],
      }),
    );
    cleanupRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['ssm:DeleteParameter', 'ssm:DeleteParameters', 'ssm:GetParameter'],
        resources: [`arn:aws:ssm:${region}:${accountId}:parameter/festive-capsule/*`],
      }),
    );
    if (props.sesFromEmail && props.sesFromEmail !== 'noreply@example.com') {
      cleanupRole.addToPolicy(
        new iam.PolicyStatement({
          actions: ['ses:SendEmail'],
          resources: ['*'],
          conditions: {
            StringEquals: { 'ses:FromAddress': props.sesFromEmail },
          },
        }),
      );
    }

    this.cleanupFn = new nodejs.NodejsFunction(this, 'CleanupFn', {
      functionName: CLEANUP_FN_NAME,
      runtime: lambda.Runtime.NODEJS_24_X,
      architecture: lambda.Architecture.ARM_64,
      timeout: cdk.Duration.minutes(5),
      memorySize: 256,
      role: cleanupRole,
      logGroup: cleanupLogGroup,
      entry: resolve(__dirname, 'cleanup-handler.ts'),
      handler: 'handler',
      bundling: {
        format: nodejs.OutputFormat.ESM,
        target: 'node24',
        mainFields: ['module', 'main'],
        banner:
          "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
      },
      environment: {
        TARGET_STACK_NAME: targetStackName,
        SELF_STACK_NAME: selfStackName,
        APP_SCHEDULE_GROUP: appScheduleGroupName,
        SSM_SECRET_PARAMS:
          '/festive-capsule/session-secret,/festive-capsule/ip-pepper',
        SES_FROM_EMAIL: props.sesFromEmail,
        NOTIFY_EMAIL: props.notifyEmail ?? props.sesFromEmail,
      },
    });

    const cleanupGroup = new scheduler.CfnScheduleGroup(
      this,
      'CleanupScheduleGroup',
      {
        name: CLEANUP_SCHEDULE_GROUP_NAME,
      },
    );

    const cleanupSchedulerRole = new iam.Role(this, 'CleanupSchedulerRole', {
      assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com', {
        conditions: {
          StringEquals: { 'aws:SourceAccount': accountId },
          ArnLike: { 'aws:SourceArn': cleanupGroup.attrArn },
        },
      }),
    });
    cleanupSchedulerRole.addToPolicy(
      new iam.PolicyStatement({
        actions: ['lambda:InvokeFunction'],
        resources: [this.cleanupFn.functionArn],
      }),
    );

    const teardownSchedule = new scheduler.CfnSchedule(
      this,
      'PreExpirationTeardownSchedule',
      {
        name: 'pre-expiration-teardown',
        groupName: CLEANUP_SCHEDULE_GROUP_NAME,
        description:
          'One-shot automated teardown of FestiveCapsuleStack before AWS Free Plan expiration',
        scheduleExpression: this.teardownExpression,
        scheduleExpressionTimezone: 'UTC',
        flexibleTimeWindow: { mode: 'OFF' },
        state: 'ENABLED',
        target: {
          arn: this.cleanupFn.functionArn,
          roleArn: cleanupSchedulerRole.roleArn,
          retryPolicy: {
            maximumRetryAttempts: 2,
            maximumEventAgeInSeconds: 3600,
          },
        },
      },
    );
    teardownSchedule.addDependency(cleanupGroup);

    new cdk.CfnOutput(this, 'TeardownScheduleAtUtc', {
      value: this.teardownExpression,
    });
    new cdk.CfnOutput(this, 'CleanupFunctionName', {
      value: this.cleanupFn.functionName,
    });
    new cdk.CfnOutput(this, 'TargetStackName', {
      value: targetStackName,
    });
  }
}
