import { GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { GetCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import {
  type OracleLeaderboardEntry,
  PRESIGN_GET_TTL_SEC,
  type RevealedItem,
  type RevealedPrivateNote,
  type RevealResponse,
  type VoteResponse,
  type VoteVerdict,
} from '@festive/shared';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors.js';
import { AwsService } from '../aws/aws.service.js';
import type {
  CapsuleMetaRecord,
  ItemRecord,
  MemberRecord,
  PrivateNoteRecord,
  StoredMediaObject,
  VoteRecord,
} from '../aws/types.js';
import { toCapsulePublicMeta, toRosterMemberStub } from '../capsule/serializers.js';
import { SecurityService } from '../security/security.service.js';
import { StateMachineService } from '../state-machine/state-machine.service.js';

@Injectable()
export class RevealService {
  constructor(
    @Inject(AwsService) private readonly aws: AwsService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(StateMachineService) private readonly stateMachine: StateMachineService,
  ) {}

  private async presignRevealMedia(mediaItems: StoredMediaObject[]) {
    return Promise.all(
      mediaItems.map(async (m) => ({
        key: m.key,
        mimeType: m.mimeType,
        sizeBytes: m.sizeBytes,
        order: m.order,
        url: await getSignedUrl(
          this.aws.s3,
          new GetObjectCommand({
            Bucket: this.aws.mediaBucket,
            Key: m.key,
            ResponseContentType: m.mimeType,
            ResponseContentDisposition: 'inline',
          }),
          { expiresIn: PRESIGN_GET_TTL_SEC },
        ),
      })),
    );
  }

  async getReveal(
    initialMeta: CapsuleMetaRecord,
    callerId?: string,
  ): Promise<RevealResponse> {
    const meta = await this.stateMachine.lazyUnsealCheck(initialMeta);
    if (meta.status !== 'UNLOCKED') {
      throw new AppError(
        'CAPSULE_LOCKED',
        HttpStatus.FORBIDDEN,
        'Capsule is not unlocked yet',
      );
    }

    const now = Date.now();
    const [rawMembers, rawItemsAll, rawVotes, rawNotesAll] = await Promise.all([
      this.aws.queryAll<MemberRecord>({
        TableName: this.aws.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :mem)',
        ExpressionAttributeValues: { ':pk': `CAP#${meta.capsuleId}`, ':mem': 'MEM#' },
      }),
      this.aws.queryAll<ItemRecord>({
        TableName: this.aws.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :item)',
        ExpressionAttributeValues: { ':pk': `CAP#${meta.capsuleId}`, ':item': 'ITEM#' },
      }),
      this.aws.queryAll<VoteRecord>({
        TableName: this.aws.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :vote)',
        ExpressionAttributeValues: { ':pk': `CAP#${meta.capsuleId}`, ':vote': 'VOTE#' },
      }),
      callerId
        ? this.aws.queryAll<PrivateNoteRecord>({
            TableName: this.aws.tableName,
            KeyConditionExpression: 'PK = :pk AND begins_with(SK, :note)',
            ExpressionAttributeValues: { ':pk': `CAP#${meta.capsuleId}`, ':note': 'NOTE#' },
          })
        : Promise.resolve([] as PrivateNoteRecord[]),
    ]);

    const members = rawMembers
      .map((m) => toRosterMemberStub(m, now))
      .sort((a, b) => a.joinedAt - b.joinedAt);

    const rawItems = rawItemsAll.sort((a, b) => a.createdAt - b.createdAt);
    const itemMap = new Map(rawItems.map((item) => [item.itemId, item]));

    const myVoteByItem = new Map<string, VoteVerdict>();
    const tallyByAuthor = new Map<string, { spotOnVotes: number; totalVotes: number }>();

    for (const vote of rawVotes) {
      // Strictly exclude votes whose ITEM# was deleted (e.g. Host moderation delete)
      const parentItem = itemMap.get(vote.itemId);
      if (!parentItem) continue;

      if (callerId && vote.voterMemberId === callerId) {
        myVoteByItem.set(vote.itemId, vote.verdict);
      }

      const entry = tallyByAuthor.get(parentItem.authorMemberId) ?? {
        spotOnVotes: 0,
        totalVotes: 0,
      };
      entry.totalVotes += 1;
      if (vote.verdict === 'SPOT_ON') {
        entry.spotOnVotes += 1;
      }
      tallyByAuthor.set(parentItem.authorMemberId, entry);
    }

    const items: RevealedItem[] = await Promise.all(
      rawItems.map(async (item) => ({
        itemId: item.itemId,
        authorMemberId: item.authorMemberId,
        ...(item.creditedName ? { creditedName: item.creditedName } : {}),
        type: item.type,
        ...(item.text !== undefined ? { text: item.text } : {}),
        ...(item.targetName ? { targetName: item.targetName } : {}),
        mediaItems: await this.presignRevealMedia(item.mediaItems),
        spotOnCount: item.spotOnCount,
        notEvenCloseCount: item.notEvenCloseCount,
        myVote: callerId ? (myVoteByItem.get(item.itemId) ?? null) : null,
        createdAt: item.createdAt,
      })),
    );

    const authorizedNotes = callerId
      ? rawNotesAll.filter(
          (note) =>
            note.recipientMemberIds.includes(callerId) ||
            (note.senderMemberId === callerId && note.keepVisibleToSender),
        )
      : [];

    const privateNotes: RevealedPrivateNote[] = await Promise.all(
      authorizedNotes
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(async (note) => ({
          noteId: note.noteId,
          senderMemberId: note.senderMemberId,
          recipientMemberIds: note.recipientMemberIds,
          keepVisibleToSender: note.keepVisibleToSender,
          attachmentType: note.attachmentType,
          ...(note.text !== undefined ? { text: note.text } : {}),
          mediaItems: await this.presignRevealMedia(note.mediaItems),
          createdAt: note.createdAt,
        })),
    );

    const memberDisplayMap = new Map(
      rawMembers.map((m) => [m.memberId, m.displayName]),
    );
    const oracleLeaderboard: OracleLeaderboardEntry[] = Array.from(
      tallyByAuthor.entries(),
    )
      .map(([memberId, counts]) => ({
        memberId,
        displayName: memberDisplayMap.get(memberId) ?? 'Guest',
        spotOnVotes: counts.spotOnVotes,
        totalVotes: counts.totalVotes,
      }))
      .sort((a, b) =>
        b.spotOnVotes !== a.spotOnVotes
          ? b.spotOnVotes - a.spotOnVotes
          : b.totalVotes - a.totalVotes,
      );

    return {
      capsule: toCapsulePublicMeta(meta),
      serverNow: now,
      members,
      items,
      privateNotes,
      oracleLeaderboard,
    };
  }

  async votePrediction(
    capsuleId: string,
    itemId: string,
    callerId: string,
    verdict: VoteVerdict,
  ): Promise<VoteResponse> {
    const now = Date.now();
    const meta = await this.stateMachine.lazyUnsealCheck(
      await this.security.getCapsuleMetaOrThrow(capsuleId),
    );
    this.security.assertNotSample(meta);

    if (meta.status !== 'UNLOCKED') {
      throw new AppError(
        'CAPSULE_LOCKED',
        HttpStatus.FORBIDDEN,
        'Voting is only allowed after reveal',
      );
    }

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const [itemRes, voteRes, freshMeta] = await Promise.all([
        this.aws.ddb.send(
          new GetCommand({
            TableName: this.aws.tableName,
            Key: { PK: `CAP#${capsuleId}`, SK: `ITEM#${itemId}` },
          }),
        ),
        this.aws.ddb.send(
          new GetCommand({
            TableName: this.aws.tableName,
            Key: { PK: `CAP#${capsuleId}`, SK: `VOTE#${itemId}#${callerId}` },
          }),
        ),
        this.security.getCapsuleMetaOrThrow(capsuleId),
      ]);

      if (freshMeta.status !== 'UNLOCKED') {
        throw new AppError(
          'CAPSULE_LOCKED',
          HttpStatus.FORBIDDEN,
          'Voting is only allowed after reveal',
        );
      }

      const item = itemRes.Item as ItemRecord | undefined;
      if (!item) {
        throw new AppError('CAPSULE_NOT_FOUND', HttpStatus.NOT_FOUND, 'Item not found');
      }
      if (item.type !== 'PREDICTION') {
        throw new AppError(
          'VALIDATION_ERROR',
          HttpStatus.BAD_REQUEST,
          'Only PREDICTION items can be voted on',
        );
      }

      const existing = voteRes.Item as VoteRecord | undefined;
      if (existing?.verdict === verdict) {
        return {
          itemId,
          myVote: verdict,
          spotOnCount: item.spotOnCount,
          notEvenCloseCount: item.notEvenCloseCount,
        };
      }

      let deltaSpotOn = 0;
      let deltaNotClose = 0;
      if (!existing) {
        deltaSpotOn = verdict === 'SPOT_ON' ? 1 : 0;
        deltaNotClose = verdict === 'NOT_EVEN_CLOSE' ? 1 : 0;
      } else if (existing.verdict === 'SPOT_ON' && verdict === 'NOT_EVEN_CLOSE') {
        deltaSpotOn = -1;
        deltaNotClose = 1;
      } else {
        deltaSpotOn = 1;
        deltaNotClose = -1;
      }

      const nextSeq = freshMeta.stateVersion + 1;
      const newSpotOn = item.spotOnCount + deltaSpotOn;
      const newNotClose = item.notEvenCloseCount + deltaNotClose;

      try {
        await this.aws.ddb.send(
          new TransactWriteCommand({
            TransactItems: [
              existing
                ? {
                    Update: {
                      TableName: this.aws.tableName,
                      Key: { PK: `CAP#${capsuleId}`, SK: `VOTE#${itemId}#${callerId}` },
                      UpdateExpression: 'SET verdict = :verdict, updatedAt = :now',
                      ConditionExpression: 'verdict = :oldVerdict',
                      ExpressionAttributeValues: {
                        ':verdict': verdict,
                        ':now': now,
                        ':oldVerdict': existing.verdict,
                      },
                    },
                  }
                : {
                    Put: {
                      TableName: this.aws.tableName,
                      Item: {
                        PK: `CAP#${capsuleId}`,
                        SK: `VOTE#${itemId}#${callerId}`,
                        itemId,
                        voterMemberId: callerId,
                        verdict,
                        createdAt: now,
                        updatedAt: now,
                      },
                      ConditionExpression: 'attribute_not_exists(PK)',
                    },
                  },
              {
                Update: {
                  TableName: this.aws.tableName,
                  Key: { PK: `CAP#${capsuleId}`, SK: `ITEM#${itemId}` },
                  UpdateExpression:
                    'SET updatedAt = :now ADD spotOnCount :d1, notEvenCloseCount :d2',
                  ConditionExpression: '#type = :PREDICTION',
                  ExpressionAttributeNames: { '#type': 'type' },
                  ExpressionAttributeValues: {
                    ':PREDICTION': 'PREDICTION',
                    ':now': now,
                    ':d1': deltaSpotOn,
                    ':d2': deltaNotClose,
                  },
                },
              },
              {
                Update: {
                  TableName: this.aws.tableName,
                  Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
                  UpdateExpression: 'SET updatedAt = :now ADD stateVersion :one',
                  ConditionExpression: '#status = :UNLOCKED AND stateVersion = :expectedVer',
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':UNLOCKED': 'UNLOCKED',
                    ':now': now,
                    ':one': 1,
                    ':expectedVer': freshMeta.stateVersion,
                  },
                },
              },
              this.stateMachine.buildSseEventPutItem(
                capsuleId,
                nextSeq,
                'VOTE_UPDATED',
                {
                  itemId,
                  spotOnCount: newSpotOn,
                  notEvenCloseCount: newNotClose,
                },
                now,
              ),
            ],
          }),
        );

        return {
          itemId,
          myVote: verdict,
          spotOnCount: newSpotOn,
          notEvenCloseCount: newNotClose,
        };
      } catch (err) {
        if (this.stateMachine.isTransactionCanceled(err)) {
          continue;
        }
        throw err;
      }
    }

    throw new AppError(
      'DUPLICATE_CONFLICT',
      HttpStatus.CONFLICT,
      'Concurrent vote conflict',
    );
  }
}
