import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DecryptCommand, KMSClient } from '@aws-sdk/client-kms';
import {
  CreateScheduleCommand,
  SchedulerClient,
  UpdateScheduleCommand,
} from '@aws-sdk/client-scheduler';
import { SendEmailCommand, SESClient } from '@aws-sdk/client-ses';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { handleSealAction, handleSealingFinalizeAction } from './seal.js';
import {
  formatSchedulerAt,
  type WorkerDeps,
  type WorkerEvent,
} from './types.js';
import { handleUnlockAction } from './unlock.js';

export type { WorkerAction, WorkerDeps, WorkerEvent } from './types.js';

const region = process.env.AWS_REGION ?? 'ap-southeast-2';
const ddbClient = new DynamoDBClient({ region });
const docClient = DynamoDBDocumentClient.from(ddbClient, {
  marshallOptions: { removeUndefinedValues: true },
});
const kmsClient = new KMSClient({ region });
const schedulerClient = new SchedulerClient({ region });
const sesClient = new SESClient({ region });

function getEnvDeps(): WorkerDeps {
  const tableName = process.env.TABLE_NAME ?? 'FestiveCapsulesTable';
  const scheduleGroupName =
    process.env.SCHEDULE_GROUP_NAME ?? 'festive-capsules-schedules';
  const schedulerRoleArn = process.env.SCHEDULER_ROLE_ARN ?? '';
  const workerFnArn = process.env.WORKER_FN_ARN ?? '';
  const kmsKeyArn = process.env.KMS_KEY_ARN;
  const appBaseUrl = process.env.APP_BASE_URL ?? 'http://localhost:5173';
  const sesFromEmail = process.env.SES_FROM_EMAIL ?? 'noreply@example.com';

  return {
    ddb: docClient,
    tableName,
    scheduleGroupName,
    appBaseUrl,
    sesFromEmail,
    sleepFn: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    scheduleFinalizeFn: async (capsuleId, targetEpochMs) => {
      if (!schedulerRoleArn || !workerFnArn) {
        throw new Error('Missing SCHEDULER_ROLE_ARN or WORKER_FN_ARN environment variables');
      }
      const input = {
        Name: `cap-${capsuleId}-finalize`,
        GroupName: scheduleGroupName,
        ScheduleExpression: formatSchedulerAt(targetEpochMs),
        ScheduleExpressionTimezone: 'UTC',
        FlexibleTimeWindow: { Mode: 'OFF' as const },
        ActionAfterCompletion: 'DELETE' as const,
        Target: {
          Arn: workerFnArn,
          RoleArn: schedulerRoleArn,
          Input: JSON.stringify({
            action: 'SEALING_FINALIZE',
            capsuleId,
          }),
        },
      };
      try {
        await schedulerClient.send(new UpdateScheduleCommand(input));
      } catch (err) {
        const errName = (err as { name?: string }).name;
        if (errName === 'ResourceNotFoundException') {
          try {
            await schedulerClient.send(new CreateScheduleCommand(input));
          } catch (createErr) {
            if ((createErr as { name?: string }).name !== 'ConflictException') {
              throw createErr;
            }
          }
          return;
        }
        if (errName === 'ConflictException') {
          return;
        }
        throw err;
      }
    },
    decryptTokenFn: async (ciphertext, capsuleId, memberId) => {
      const out = await kmsClient.send(
        new DecryptCommand({
          ...(kmsKeyArn ? { KeyId: kmsKeyArn } : {}),
          CiphertextBlob: Buffer.from(ciphertext, 'base64'),
          EncryptionContext: { capsuleId, memberId },
        }),
      );
      if (!out.Plaintext) {
        throw new Error('KMS Decrypt returned empty Plaintext');
      }
      return Buffer.from(out.Plaintext).toString('utf8');
    },
    sendEmailFn: async ({ to, subject, html }) => {
      await sesClient.send(
        new SendEmailCommand({
          Source: sesFromEmail,
          Destination: { ToAddresses: [to] },
          Message: {
            Subject: { Data: subject, Charset: 'UTF-8' },
            Body: { Html: { Data: html, Charset: 'UTF-8' } },
          },
        }),
      );
    },
  };
}

export async function processWorkerEvent(
  event: WorkerEvent,
  deps: WorkerDeps,
): Promise<{ handled: boolean }> {
  switch (event.action) {
    case 'SEAL':
      return handleSealAction(event, deps);
    case 'SEALING_FINALIZE':
      return handleSealingFinalizeAction(event, deps);
    case 'UNLOCK':
      return handleUnlockAction(event, deps);
    default:
      return { handled: false };
  }
}

export const handler = async (event: WorkerEvent): Promise<{ handled: boolean }> => {
  return processWorkerEvent(event, getEnvDeps());
};
