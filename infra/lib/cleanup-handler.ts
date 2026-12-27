import {
  CloudFormationClient,
  DeleteStackCommand,
  DescribeStacksCommand,
} from '@aws-sdk/client-cloudformation';
import {
  DeleteScheduleCommand,
  ListSchedulesCommand,
  SchedulerClient,
} from '@aws-sdk/client-scheduler';
import { SESClient, SendEmailCommand } from '@aws-sdk/client-ses';
import { DeleteParametersCommand, SSMClient } from '@aws-sdk/client-ssm';

const region = process.env.AWS_REGION ?? 'ap-southeast-2';
const cfn = new CloudFormationClient({ region });
const scheduler = new SchedulerClient({ region });
const ssm = new SSMClient({ region });
const ses = new SESClient({ region });

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isStackMissingError(err: unknown): boolean {
  const name = (err as { name?: string })?.name ?? '';
  const msg = (err as { message?: string })?.message ?? '';
  return name === 'ValidationError' && msg.includes('does not exist');
}

async function clearScheduleGroup(groupName: string): Promise<number> {
  let deleted = 0;
  let nextToken: string | undefined;
  do {
    const res = await scheduler.send(
      new ListSchedulesCommand({
        GroupName: groupName,
        NextToken: nextToken,
      }),
    );
    for (const item of res.Schedules ?? []) {
      if (!item.Name) continue;
      try {
        await scheduler.send(
          new DeleteScheduleCommand({
            GroupName: groupName,
            Name: item.Name,
          }),
        );
        deleted += 1;
      } catch (err) {
        if ((err as { name?: string })?.name !== 'ResourceNotFoundException') {
          throw err;
        }
      }
    }
    nextToken = res.NextToken;
  } while (nextToken);
  return deleted;
}

async function waitForStackDeletion(stackName: string, timeoutMs: number): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const desc = await cfn.send(new DescribeStacksCommand({ StackName: stackName }));
      const stack = desc.Stacks?.[0];
      if (!stack || stack.StackStatus === 'DELETE_COMPLETE') {
        return 'DELETE_COMPLETE';
      }
      if (stack.StackStatus === 'DELETE_FAILED') {
        throw new Error(
          `Stack ${stackName} entered DELETE_FAILED: ${stack.StackStatusReason ?? 'unknown reason'}`,
        );
      }
    } catch (err) {
      if (isStackMissingError(err)) {
        return 'DELETE_COMPLETE';
      }
      throw err;
    }
    await sleep(10_000);
  }
  return 'DELETE_IN_PROGRESS';
}

async function sendSummaryEmail(
  fromEmail: string | undefined,
  toEmail: string | undefined,
  subject: string,
  body: string,
): Promise<void> {
  if (!fromEmail || !toEmail || fromEmail === 'noreply@example.com') {
    return;
  }
  try {
    await ses.send(
      new SendEmailCommand({
        Source: fromEmail,
        Destination: { ToAddresses: [toEmail] },
        Message: {
          Subject: { Data: subject, Charset: 'UTF-8' },
          Body: { Text: { Data: body, Charset: 'UTF-8' } },
        },
      }),
    );
  } catch (err) {
    console.warn('[cleanup] SES notification failed:', (err as Error).message);
  }
}

export async function handler(): Promise<{
  targetStack: string;
  targetStatus: string;
  schedulesCleared: number;
  selfDeleteTriggered: boolean;
}> {
  const targetStackName = process.env.TARGET_STACK_NAME ?? 'FestiveCapsuleStack';
  const selfStackName = process.env.SELF_STACK_NAME ?? 'FestiveCapsuleCleanupStack';
  const appScheduleGroup = process.env.APP_SCHEDULE_GROUP ?? 'festive-capsules-schedules';
  const ssmParams = (process.env.SSM_SECRET_PARAMS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const sesFromEmail = process.env.SES_FROM_EMAIL;
  const notifyEmail = process.env.NOTIFY_EMAIL ?? sesFromEmail;

  let schedulesCleared = 0;
  try {
    schedulesCleared = await clearScheduleGroup(appScheduleGroup);
  } catch (err) {
    if ((err as { name?: string })?.name !== 'ResourceNotFoundException') {
      console.warn('[cleanup] Could not clear schedule group:', (err as Error).message);
    }
  }

  let alreadyGone = false;
  try {
    const existing = await cfn.send(new DescribeStacksCommand({ StackName: targetStackName }));
    const status = existing.Stacks?.[0]?.StackStatus;
    if (!status || status === 'DELETE_COMPLETE') {
      alreadyGone = true;
    } else if (status !== 'DELETE_IN_PROGRESS') {
      await cfn.send(new DeleteStackCommand({ StackName: targetStackName }));
    }
  } catch (err) {
    if (isStackMissingError(err)) {
      alreadyGone = true;
    } else {
      throw err;
    }
  }

  const targetStatus = alreadyGone
    ? 'ALREADY_DELETED'
    : await waitForStackDeletion(targetStackName, 210_000);

  if (ssmParams.length > 0 && targetStatus !== 'DELETE_IN_PROGRESS') {
    try {
      await ssm.send(new DeleteParametersCommand({ Names: ssmParams }));
    } catch (err) {
      console.warn('[cleanup] SSM DeleteParameters warning:', (err as Error).message);
    }
  }

  await sendSummaryEmail(
    sesFromEmail,
    notifyEmail,
    `[AWS Teardown] ${targetStackName}: ${targetStatus}`,
    [
      `Scheduled pre-expiration teardown executed in ${region}.`,
      `Target stack: ${targetStackName} -> ${targetStatus}`,
      `Pending app schedules cleared: ${schedulesCleared}`,
      targetStatus === 'DELETE_COMPLETE' || targetStatus === 'ALREADY_DELETED'
        ? `Triggered cleanup of ${selfStackName} as well.`
        : `Check AWS CloudFormation console (${region}) for ${targetStackName} completion before deleting ${selfStackName}.`,
    ].join('\n'),
  );

  let selfDeleteTriggered = false;
  if (
    selfStackName &&
    (targetStatus === 'DELETE_COMPLETE' || targetStatus === 'ALREADY_DELETED')
  ) {
    await cfn.send(new DeleteStackCommand({ StackName: selfStackName }));
    selfDeleteTriggered = true;
  }

  return {
    targetStack: targetStackName,
    targetStatus,
    schedulesCleared,
    selfDeleteTriggered,
  };
}
