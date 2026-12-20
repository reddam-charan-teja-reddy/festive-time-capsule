import { UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  type CapsuleMetaItem,
  escapeHtml,
  type MemberItem,
  queryAllItems,
  type WorkerDeps,
} from './types.js';

export async function dispatchUnlockEmails(
  capsuleId: string,
  meta: CapsuleMetaItem,
  deps: WorkerDeps,
): Promise<void> {
  if (meta.status !== 'UNLOCKED' || meta.unlockEmailsSent) {
    return;
  }

  const members = await queryAllItems<MemberItem>(deps.ddb, {
    TableName: deps.tableName,
    KeyConditionExpression: 'PK = :pk AND begins_with(SK, :mem)',
    ExpressionAttributeValues: {
      ':pk': `CAP#${capsuleId}`,
      ':mem': 'MEM#',
    },
  });

  const recipients = members.filter(
    (m) => typeof m.email === 'string' && m.email.length > 0,
  );

  let allDelivered = true;
  for (let i = 0; i < recipients.length; i += 1) {
    const member = recipients[i]!;
    if (member.unlockEmailSentAt) {
      continue;
    }

    let sent = false;
    for (let retry = 0; retry < 3; retry += 1) {
      try {
        let link = `${deps.appBaseUrl}/c/${meta.slug}`;
        if (member.encryptedSaveToken) {
          const rawToken = await deps.decryptTokenFn(
            member.encryptedSaveToken,
            capsuleId,
            member.memberId,
          );
          link = `${deps.appBaseUrl}/c/${meta.slug}?key=${rawToken}`;
        }
        const safeLink = escapeHtml(link);
        await deps.sendEmailFn({
          to: member.email!,
          subject: `${meta.title} is now unlocked!`,
          html: `<p>Hi ${escapeHtml(member.displayName)},</p><p>Your Festive Time Capsule <strong>${escapeHtml(meta.title)}</strong> is now unlocked. Open it with your personal link:</p><p><a href="${safeLink}">${safeLink}</a></p>`,
        });
        sent = true;
        break;
      } catch (err) {
        const errName = (err as Error).name;
        const isThrottle =
          errName === 'ThrottlingException' ||
          errName === 'TooManyRequestsException' ||
          errName === 'ServiceUnavailableException';
        if (isThrottle && retry < 2) {
          await deps.sleepFn(1000 * (retry + 1));
          continue;
        }
        console.warn(
          '[worker:ses] Failed sending unlock email for member',
          member.memberId,
          errName,
          (err as Error).message,
        );
        break;
      }
    }

    if (sent) {
      await deps.ddb
        .send(
          new UpdateCommand({
            TableName: deps.tableName,
            Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${member.memberId}` },
            UpdateExpression: 'SET unlockEmailSentAt = :now',
            ExpressionAttributeValues: { ':now': Date.now() },
          }),
        )
        .catch(() => undefined);
    } else {
      allDelivered = false;
    }

    if (i < recipients.length - 1) {
      await deps.sleepFn(1100);
    }
  }

  if (allDelivered) {
    await deps.ddb
      .send(
        new UpdateCommand({
          TableName: deps.tableName,
          Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
          UpdateExpression: 'SET unlockEmailsSent = :true',
          ConditionExpression:
            '#status = :UNLOCKED AND (unlockEmailsSent = :false OR attribute_not_exists(unlockEmailsSent))',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':UNLOCKED': 'UNLOCKED',
            ':true': true,
            ':false': false,
          },
        }),
      )
      .catch(() => undefined);
  }
}
