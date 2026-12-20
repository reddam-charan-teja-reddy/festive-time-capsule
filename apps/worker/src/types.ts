import {
  QueryCommand,
  type DynamoDBDocumentClient,
  type QueryCommandInput,
} from '@aws-sdk/lib-dynamodb';
import { EVT_TTL_SEC, type CapsuleStatus, type SseEventType } from '@festive/shared';

export type WorkerAction = 'SEAL' | 'SEALING_FINALIZE' | 'UNLOCK';

export interface WorkerEvent {
  action: WorkerAction;
  capsuleId: string;
  expectedAt?: number;
}

export interface CapsuleMetaItem {
  PK: string;
  SK: 'META';
  capsuleId: string;
  slug: string;
  title: string;
  status: CapsuleStatus;
  sealAt?: number;
  unlockAt: number;
  sealFinalizeAt?: number;
  unlockEmailsSent: boolean;
  itemCount: number;
  privateNoteCount: number;
  stateVersion: number;
}

export interface MemberItem {
  PK: string;
  SK: string;
  memberId: string;
  displayName: string;
  email?: string;
  encryptedSaveToken?: string;
  unlockEmailSentAt?: number;
}

export interface StagingItem {
  PK: string;
  SK: string;
  uploadId: string;
  status: string;
  expiresAt: number;
}

export interface WorkerDeps {
  ddb: DynamoDBDocumentClient;
  tableName: string;
  scheduleGroupName: string;
  appBaseUrl: string;
  sesFromEmail: string;
  sleepFn: (ms: number) => Promise<void>;
  scheduleFinalizeFn: (capsuleId: string, targetEpochMs: number) => Promise<void>;
  decryptTokenFn: (
    encryptedSaveToken: string,
    capsuleId: string,
    memberId: string,
  ) => Promise<string>;
  sendEmailFn: (params: {
    to: string;
    subject: string;
    html: string;
  }) => Promise<void>;
}

export async function queryAllItems<T = Record<string, unknown>>(
  ddb: DynamoDBDocumentClient,
  input: Omit<QueryCommandInput, 'ExclusiveStartKey'>,
): Promise<T[]> {
  const items: T[] = [];
  let lastKey: Record<string, unknown> | undefined;
  do {
    const res = await ddb.send(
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

export function padSeq(seq: number): string {
  return String(seq).padStart(12, '0');
}

export function formatSchedulerAt(epochMs: number): string {
  const roundedUpMs = Math.ceil(epochMs / 1000) * 1000;
  const d = new Date(roundedUpMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `at(${yyyy}-${mm}-${dd}T${hh}:${min}:${ss})`;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isTransactionCanceled(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { name?: string }).name === 'TransactionCanceledException'
  );
}

export function buildSseEventPutItem(
  tableName: string,
  capsuleId: string,
  seq: number,
  type: (typeof SseEventType)[number],
  payload: Record<string, unknown>,
  now: number,
) {
  return {
    Put: {
      TableName: tableName,
      Item: {
        PK: `CAP#${capsuleId}`,
        SK: `EVT#${padSeq(seq)}`,
        seq,
        type,
        payload: JSON.stringify(payload),
        createdAt: now,
        ttl: Math.floor(now / 1000) + EVT_TTL_SEC,
      },
      ConditionExpression: 'attribute_not_exists(PK)',
    },
  };
}
