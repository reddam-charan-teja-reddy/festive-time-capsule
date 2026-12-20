import { randomUUID } from 'node:crypto';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import {
  type AuthorItemView,
  type AuthorPrivateNoteView,
  CAPSULE_HARD_MAX_BYTES,
  type ContributionType,
  type CreateItemRequest,
  type CreatePrivateNoteRequest,
  type DeleteResponse,
  MAX_PHOTOS_PER_DROP,
  MAX_PRIVATE_NOTES_PER_MEMBER,
  type PatchItemRequest,
  type PatchPrivateNoteRequest,
  PRESIGN_GET_TTL_SEC,
  type PrivateNoteAttachmentType,
  type UploadKind,
  verifyMagicBytes,
} from '@festive/shared';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { ulid } from 'ulid';
import { AppError } from '../../common/errors.js';
import { AwsService } from '../aws/aws.service.js';
import type {
  CapsuleMetaRecord,
  ItemRecord,
  MemberRecord,
  PrivateNoteRecord,
  StagingRecord,
  StoredMediaObject,
} from '../aws/types.js';
import { toWrappedItemStub } from '../capsule/serializers.js';
import { SecurityService } from '../security/security.service.js';
import { StateMachineService } from '../state-machine/state-machine.service.js';

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/webm': 'webm',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

function expectedCategoryForType(
  type: ContributionType | PrivateNoteAttachmentType,
): 'VOICE' | 'VIDEO' | 'PHOTO' | null {
  switch (type) {
    case 'VOICE':
      return 'VOICE';
    case 'VIDEO':
      return 'VIDEO';
    case 'PHOTO_SET':
      return 'PHOTO';
    case 'PREDICTION':
    case 'TEXT':
      return null;
  }
}

@Injectable()
export class ItemNoteService {
  constructor(
    @Inject(AwsService) private readonly aws: AwsService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(StateMachineService) private readonly stateMachine: StateMachineService,
  ) {}

  private async promoteStagingUploads(
    capsuleId: string,
    callerId: string,
    targetId: string,
    meta: CapsuleMetaRecord,
    rawUploadIds: string[],
    expectedCategory: 'VOICE' | 'VIDEO' | 'PHOTO' | null,
    expectedKinds: UploadKind[],
    now: number,
  ): Promise<{
    stagingRecords: StagingRecord[];
    promotedMedia: StoredMediaObject[];
    stagingKeysToDelete: string[];
  }> {
    const uploadIds = Array.from(new Set(rawUploadIds));
    if (uploadIds.length === 0) {
      return { stagingRecords: [], promotedMedia: [], stagingKeysToDelete: [] };
    }
    if (!expectedCategory) {
      throw new AppError(
        'VALIDATION_ERROR',
        HttpStatus.BAD_REQUEST,
        'Text-only drops cannot attach media uploads',
      );
    }

    const stagingRecords: StagingRecord[] = [];
    for (const uploadId of uploadIds) {
      const res = await this.aws.ddb.send(
        new GetCommand({
          TableName: this.aws.tableName,
          Key: { PK: `CAP#${capsuleId}`, SK: `STG#${uploadId}` },
        }),
      );
      const stg = res.Item as StagingRecord | undefined;
      if (!stg) {
        throw new AppError(
          'VALIDATION_ERROR',
          HttpStatus.BAD_REQUEST,
          `Upload ${uploadId} not found`,
        );
      }
      if (stg.memberId !== callerId) {
        throw new AppError(
          'FORBIDDEN',
          HttpStatus.FORBIDDEN,
          'Cannot commit another member upload',
        );
      }
      if (stg.status !== 'ACTIVE' || stg.expiresAt <= now) {
        throw new AppError(
          'VALIDATION_ERROR',
          HttpStatus.BAD_REQUEST,
          `Upload ${uploadId} is not active`,
        );
      }
      if (stg.mediaCategory !== expectedCategory) {
        throw new AppError(
          'INVALID_MIME',
          HttpStatus.BAD_REQUEST,
          `Upload ${uploadId} category ${stg.mediaCategory} does not match ${expectedCategory}`,
        );
      }
      if (!expectedKinds.includes(stg.kind)) {
        throw new AppError(
          'VALIDATION_ERROR',
          HttpStatus.BAD_REQUEST,
          `Upload ${uploadId} kind ${stg.kind} is invalid for this operation`,
        );
      }
      if (
        meta.status === 'SEALING' &&
        (meta.sealingStartedAt === undefined ||
          meta.sealFinalizeAt === undefined ||
          stg.createdAt > meta.sealingStartedAt ||
          now > meta.sealFinalizeAt)
      ) {
        throw new AppError(
          'CAPSULE_SEALING',
          HttpStatus.CONFLICT,
          'Upload was not started before capsule sealing began',
        );
      }
      stagingRecords.push(stg);
    }

    const promotedMedia: StoredMediaObject[] = [];
    const stagingKeysToDelete: string[] = [];

    try {
      for (let idx = 0; idx < stagingRecords.length; idx += 1) {
        const stg = stagingRecords[idx]!;
        let actualBytes = 0;
        let headerBytes: Uint8Array;
        try {
          const head = await this.aws.s3.send(
            new HeadObjectCommand({
              Bucket: this.aws.mediaBucket,
              Key: stg.stagingKey,
            }),
          );
          actualBytes = Number(head.ContentLength ?? 0);
          if (actualBytes <= 0 || actualBytes > stg.declaredBytes) {
            throw new AppError(
              'PAYLOAD_TOO_LARGE',
              HttpStatus.PAYLOAD_TOO_LARGE,
              'Uploaded object size invalid or exceeds declared bytes',
            );
          }

          const rangeObj = await this.aws.s3.send(
            new GetObjectCommand({
              Bucket: this.aws.mediaBucket,
              Key: stg.stagingKey,
              Range: 'bytes=0-4095',
            }),
          );
          headerBytes = await rangeObj.Body!.transformToByteArray();
        } catch (s3Err) {
          const errName = (s3Err as { name?: string }).name;
          if (errName === 'NotFound' || errName === 'NoSuchKey') {
            throw new AppError(
              'VALIDATION_ERROR',
              HttpStatus.BAD_REQUEST,
              `Staged upload ${stg.uploadId} has not been uploaded to S3 yet`,
            );
          }
          throw s3Err;
        }
        if (!verifyMagicBytes(stg.mimeType, headerBytes)) {
          await this.aws.s3
            .send(
              new DeleteObjectCommand({
                Bucket: this.aws.mediaBucket,
                Key: stg.stagingKey,
              }),
            )
            .catch(() => undefined);
          throw new AppError(
            'MAGIC_BYTE_MISMATCH',
            HttpStatus.BAD_REQUEST,
            `File content does not match declared MIME ${stg.mimeType}`,
          );
        }

        const ext = MIME_TO_EXT[stg.mimeType] ?? 'bin';
        const destKey = `media/${capsuleId}/${targetId}/${randomUUID()}.${ext}`;
        await this.aws.s3.send(
          new CopyObjectCommand({
            Bucket: this.aws.mediaBucket,
            CopySource: encodeURI(`${this.aws.mediaBucket}/${stg.stagingKey}`),
            Key: destKey,
            ContentType: stg.mimeType,
            MetadataDirective: 'REPLACE',
          }),
        );

        promotedMedia.push({
          key: destKey,
          mimeType: stg.mimeType,
          sizeBytes: actualBytes,
          order: idx,
        });
        stagingKeysToDelete.push(stg.stagingKey);
      }
    } catch (err) {
      await this.deleteS3Keys(promotedMedia.map((m) => m.key));
      throw err;
    }

    return { stagingRecords, promotedMedia, stagingKeysToDelete };
  }

  private async deleteS3Keys(keys: string[]): Promise<void> {
    await Promise.all(
      keys.map((Key) =>
        this.aws.s3
          .send(new DeleteObjectCommand({ Bucket: this.aws.mediaBucket, Key }))
          .catch(() => undefined),
      ),
    );
  }

  private async presignAuthorMedia(mediaItems: StoredMediaObject[]) {
    return Promise.all(
      mediaItems.map(async (m) => ({
        key: m.key,
        mimeType: m.mimeType,
        sizeBytes: m.sizeBytes,
        order: m.order,
        previewUrl: await getSignedUrl(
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

  private toAuthorItemView(
    item: ItemRecord,
    mediaItems: Awaited<ReturnType<ItemNoteService['presignAuthorMedia']>>,
  ): AuthorItemView {
    return {
      itemId: item.itemId,
      authorMemberId: item.authorMemberId,
      ...(item.creditedName ? { creditedName: item.creditedName } : {}),
      type: item.type,
      ...(item.text !== undefined ? { text: item.text } : {}),
      ...(item.targetName ? { targetName: item.targetName } : {}),
      mediaItems,
      totalBytes: item.totalBytes,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    };
  }

  private toAuthorNoteView(
    note: PrivateNoteRecord,
    mediaItems: Awaited<ReturnType<ItemNoteService['presignAuthorMedia']>>,
  ): AuthorPrivateNoteView {
    return {
      noteId: note.noteId,
      senderMemberId: note.senderMemberId,
      recipientMemberIds: note.recipientMemberIds,
      keepVisibleToSender: note.keepVisibleToSender,
      attachmentType: note.attachmentType,
      ...(note.text !== undefined ? { text: note.text } : {}),
      mediaItems,
      totalBytes: note.totalBytes,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
    };
  }

  private async maybeFinalizeSealing(capsuleId: string): Promise<void> {
    const now = Date.now();
    const meta = await this.stateMachine.getMeta(capsuleId);
    if (!meta || meta.status !== 'SEALING') {
      return;
    }
    const active = await this.stateMachine.getActiveStaging(capsuleId, now);
    if (active.length === 0) {
      await this.stateMachine.finalizeSeal(capsuleId, now, true);
      const updated = await this.stateMachine.getMeta(capsuleId);
      if (updated && updated.status === 'SEALED' && now >= updated.unlockAt) {
        await this.stateMachine.unlockCapsule(capsuleId, now, false);
      }
    }
  }

  async createItem(
    capsuleId: string,
    callerId: string,
    dto: CreateItemRequest,
  ): Promise<{ item: AuthorItemView }> {
    const now = Date.now();
    const initialMeta = await this.stateMachine.lazySealCheck(
      await this.security.getCapsuleMetaOrThrow(capsuleId),
    );
    this.security.assertNotSample(initialMeta);

    if (initialMeta.status === 'SEALED' || initialMeta.status === 'UNLOCKED') {
      throw new AppError(
        'CAPSULE_SEALED',
        HttpStatus.CONFLICT,
        'Capsule is sealed',
      );
    }

    const uploadIds = Array.from(new Set(dto.uploadIds ?? []));
    if (initialMeta.status === 'SEALING' && uploadIds.length === 0) {
      throw new AppError(
        'CAPSULE_SEALING',
        HttpStatus.CONFLICT,
        'Capsule is sealing and only pre-existing uploads may finish',
      );
    }
    if (!initialMeta.settings.allowedTypes.includes(dto.type)) {
      throw new AppError(
        'VALIDATION_ERROR',
        HttpStatus.BAD_REQUEST,
        `Contribution type ${dto.type} is disabled for this capsule`,
      );
    }

    const itemId = ulid();
    const { stagingRecords, promotedMedia, stagingKeysToDelete } =
      await this.promoteStagingUploads(
        capsuleId,
        callerId,
        itemId,
        initialMeta,
        uploadIds,
        expectedCategoryForType(dto.type),
        ['ITEM'],
        now,
      );

    const actualBytes = promotedMedia.reduce((s, m) => s + m.sizeBytes, 0);
    const maxBefore = CAPSULE_HARD_MAX_BYTES - actualBytes;
    const item: ItemRecord = {
      PK: `CAP#${capsuleId}`,
      SK: `ITEM#${itemId}`,
      itemId,
      authorMemberId: callerId,
      ...(dto.creditedName ? { creditedName: dto.creditedName } : {}),
      type: dto.type,
      ...(dto.text !== undefined ? { text: dto.text } : {}),
      ...(dto.targetName ? { targetName: dto.targetName } : {}),
      mediaItems: promotedMedia,
      totalBytes: actualBytes,
      spotOnCount: 0,
      notEvenCloseCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    let committed = false;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const txNow = Date.now();
      const meta = await this.security.getCapsuleMetaOrThrow(capsuleId);
      if (meta.status === 'SEALED' || meta.status === 'UNLOCKED') {
        break;
      }
      if (
        meta.status === 'SEALING' &&
        (meta.sealFinalizeAt === undefined || txNow > meta.sealFinalizeAt)
      ) {
        break;
      }
      if (meta.totalBytes > maxBefore) {
        await this.deleteS3Keys(promotedMedia.map((m) => m.key));
        throw new AppError(
          'QUOTA_EXCEEDED',
          HttpStatus.BAD_REQUEST,
          'Capsule 2 GB storage limit exceeded',
        );
      }

      const nextSeq = meta.stateVersion + 1;
      try {
        await this.aws.ddb.send(
          new TransactWriteCommand({
            TransactItems: [
              ...stagingRecords.map((stg) => ({
                Update: {
                  TableName: this.aws.tableName,
                  Key: { PK: `CAP#${capsuleId}`, SK: `STG#${stg.uploadId}` },
                  UpdateExpression: 'SET #status = :COMMITTED',
                  ConditionExpression: '#status = :ACTIVE AND memberId = :callerId',
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':COMMITTED': 'COMMITTED',
                    ':ACTIVE': 'ACTIVE',
                    ':callerId': callerId,
                  },
                },
              })),
              {
                Put: {
                  TableName: this.aws.tableName,
                  Item: item,
                  ConditionExpression: 'attribute_not_exists(PK)',
                },
              },
              {
                Update: {
                  TableName: this.aws.tableName,
                  Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
                  UpdateExpression:
                    'SET updatedAt = :now ADD totalBytes :bytes, itemCount :one, stateVersion :one',
                  ConditionExpression:
                    '(#status = :OPEN OR (#status = :SEALING AND :now <= sealFinalizeAt)) AND totalBytes <= :maxBefore AND stateVersion = :expectedVer',
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':OPEN': 'OPEN',
                    ':SEALING': 'SEALING',
                    ':now': txNow,
                    ':bytes': actualBytes,
                    ':one': 1,
                    ':maxBefore': maxBefore,
                    ':expectedVer': meta.stateVersion,
                  },
                },
              },
              this.stateMachine.buildSseEventPutItem(
                capsuleId,
                nextSeq,
                'ITEM_ADDED',
                { item: toWrappedItemStub(item) },
                txNow,
              ),
              {
                Update: {
                  TableName: this.aws.tableName,
                  Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${callerId}` },
                  UpdateExpression: 'ADD dropCount :one',
                  ConditionExpression: 'dropCount < :maxDrops',
                  ExpressionAttributeValues: {
                    ':one': 1,
                    ':maxDrops': meta.settings.maxDropsPerMember,
                  },
                },
              },
            ],
          }),
        );
        committed = true;
        break;
      } catch (err) {
        if (this.stateMachine.isTransactionCanceled(err)) {
          const member = await this.security.getMemberOrThrow(capsuleId, callerId);
          if (member.dropCount >= meta.settings.maxDropsPerMember) {
            await this.deleteS3Keys(promotedMedia.map((m) => m.key));
            throw new AppError(
              'QUOTA_EXCEEDED',
              HttpStatus.BAD_REQUEST,
              'Member drop limit reached',
            );
          }
          for (const stg of stagingRecords) {
            const stgRes = await this.aws.ddb.send(
              new GetCommand({
                TableName: this.aws.tableName,
                Key: { PK: `CAP#${capsuleId}`, SK: `STG#${stg.uploadId}` },
              }),
            );
            if ((stgRes.Item as StagingRecord | undefined)?.status !== 'ACTIVE') {
              await this.deleteS3Keys(promotedMedia.map((m) => m.key));
              throw new AppError(
                'VALIDATION_ERROR',
                HttpStatus.BAD_REQUEST,
                `Upload ${stg.uploadId} is no longer active`,
              );
            }
          }
          continue;
        }
        await this.deleteS3Keys(promotedMedia.map((m) => m.key));
        throw err;
      }
    }

    if (!committed) {
      await this.deleteS3Keys(promotedMedia.map((m) => m.key));
      throw new AppError(
        'CAPSULE_SEALED',
        HttpStatus.CONFLICT,
        'Unable to commit item in current capsule state',
      );
    }

    await this.deleteS3Keys(stagingKeysToDelete);
    await this.maybeFinalizeSealing(capsuleId);

    const mediaWithUrls = await this.presignAuthorMedia(promotedMedia);
    return { item: this.toAuthorItemView(item, mediaWithUrls) };
  }

  private resolvePatchMediaInputs(
    kindType: ContributionType | PrivateNoteAttachmentType,
    existingMedia: StoredMediaObject[],
    keepMediaKeys: string[] | undefined,
    rawAddUploadIds: string[] | undefined,
    dtoText: string | undefined,
    existingText: string | undefined,
  ): {
    keptMedia: StoredMediaObject[];
    removedKeys: string[];
    addUploadIds: string[];
    nextText: string | undefined;
  } {
    const keepSet = new Set(keepMediaKeys ?? existingMedia.map((m) => m.key));
    const keptMedia = existingMedia.filter((m) => keepSet.has(m.key));
    const removedKeys = existingMedia
      .filter((m) => !keepSet.has(m.key))
      .map((m) => m.key);

    if (
      keepMediaKeys &&
      keptMedia.length !== Array.from(new Set(keepMediaKeys)).length
    ) {
      throw new AppError(
        'VALIDATION_ERROR',
        HttpStatus.BAD_REQUEST,
        'keepMediaKeys contains an invalid key',
      );
    }

    const addUploadIds = Array.from(new Set(rawAddUploadIds ?? []));
    const totalMediaCount = keptMedia.length + addUploadIds.length;

    if (kindType === 'PHOTO_SET' && (totalMediaCount < 1 || totalMediaCount > MAX_PHOTOS_PER_DROP)) {
      throw new AppError(
        'VALIDATION_ERROR',
        HttpStatus.BAD_REQUEST,
        `PHOTO_SET must have 1 to ${MAX_PHOTOS_PER_DROP} photos`,
      );
    }
    if ((kindType === 'VOICE' || kindType === 'VIDEO') && totalMediaCount !== 1) {
      throw new AppError(
        'VALIDATION_ERROR',
        HttpStatus.BAD_REQUEST,
        `${kindType} must have exactly 1 media attachment`,
      );
    }
    if ((kindType === 'PREDICTION' || kindType === 'TEXT') && totalMediaCount !== 0) {
      throw new AppError(
        'VALIDATION_ERROR',
        HttpStatus.BAD_REQUEST,
        `${kindType} cannot include media attachments`,
      );
    }

    let nextText: string | undefined = existingText;
    if (dtoText !== undefined) {
      const trimmed = dtoText.trim();
      if ((kindType === 'PREDICTION' || kindType === 'TEXT') && trimmed.length === 0) {
        throw new AppError(
          'VALIDATION_ERROR',
          HttpStatus.BAD_REQUEST,
          `text cannot be empty for ${kindType}`,
        );
      }
      nextText = trimmed.length > 0 ? trimmed : undefined;
    }

    return { keptMedia, removedKeys, addUploadIds, nextText };
  }

  private async assertRecipientsExist(
    capsuleId: string,
    recipientMemberIds: string[],
  ): Promise<string[]> {
    const unique = Array.from(new Set(recipientMemberIds));
    const members = await this.aws.queryAll<MemberRecord>({
      TableName: this.aws.tableName,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :mem)',
      ExpressionAttributeValues: { ':pk': `CAP#${capsuleId}`, ':mem': 'MEM#' },
    });
    const memberSet = new Set(members.map((m) => m.memberId));
    for (const rId of unique) {
      if (!memberSet.has(rId)) {
        throw new AppError(
          'VALIDATION_ERROR',
          HttpStatus.BAD_REQUEST,
          `Recipient member ${rId} does not belong to capsule`,
        );
      }
    }
    return unique;
  }

  async patchItem(
    capsuleId: string,
    itemId: string,
    callerId: string,
    dto: PatchItemRequest,
  ): Promise<{ item: AuthorItemView }> {
    const now = Date.now();
    const meta = await this.stateMachine.lazySealCheck(
      await this.security.getCapsuleMetaOrThrow(capsuleId),
    );
    this.security.assertNotSample(meta);

    if (meta.status !== 'OPEN') {
      throw new AppError(
        meta.status === 'SEALING' ? 'CAPSULE_SEALING' : 'CAPSULE_SEALED',
        HttpStatus.CONFLICT,
        'Items can only be edited while capsule is OPEN',
      );
    }

    const itemRes = await this.aws.ddb.send(
      new GetCommand({
        TableName: this.aws.tableName,
        Key: { PK: `CAP#${capsuleId}`, SK: `ITEM#${itemId}` },
      }),
    );
    const existing = itemRes.Item as ItemRecord | undefined;
    if (!existing) {
      throw new AppError('CAPSULE_NOT_FOUND', HttpStatus.NOT_FOUND, 'Item not found');
    }
    if (existing.authorMemberId !== callerId) {
      throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN, 'Only the author can edit this item');
    }

    const expectedOldBytes = existing.totalBytes;
    const { keptMedia, removedKeys, addUploadIds, nextText } =
      this.resolvePatchMediaInputs(
        existing.type,
        existing.mediaItems,
        dto.keepMediaKeys,
        dto.addUploadIds,
        dto.text,
        existing.text,
      );

    const { stagingRecords, promotedMedia, stagingKeysToDelete } =
      await this.promoteStagingUploads(
        capsuleId,
        callerId,
        itemId,
        meta,
        addUploadIds,
        expectedCategoryForType(existing.type),
        ['PATCH_ITEM', 'ITEM'],
        now,
      );

    const newMediaItems: StoredMediaObject[] = [
      ...keptMedia,
      ...promotedMedia,
    ].map((m, order) => ({ ...m, order }));
    const newTotalBytes = newMediaItems.reduce((s, m) => s + m.sizeBytes, 0);
    const deltaBytes = newTotalBytes - expectedOldBytes;
    const maxBefore =
      deltaBytes > 0 ? CAPSULE_HARD_MAX_BYTES - deltaBytes : CAPSULE_HARD_MAX_BYTES;

    const newTargetName =
      dto.targetName !== undefined
        ? dto.targetName.trim() || undefined
        : existing.targetName;
    const newCreditedName =
      dto.creditedName !== undefined
        ? dto.creditedName.trim() || undefined
        : existing.creditedName;

    const updatedItem: ItemRecord = {
      PK: existing.PK,
      SK: existing.SK,
      itemId: existing.itemId,
      authorMemberId: existing.authorMemberId,
      ...(newCreditedName ? { creditedName: newCreditedName } : {}),
      type: existing.type,
      ...(nextText !== undefined ? { text: nextText } : {}),
      ...(newTargetName ? { targetName: newTargetName } : {}),
      mediaItems: newMediaItems,
      totalBytes: newTotalBytes,
      spotOnCount: existing.spotOnCount,
      notEvenCloseCount: existing.notEvenCloseCount,
      createdAt: existing.createdAt,
      updatedAt: now,
    };

    let updatedOk = false;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const freshMeta = await this.security.getCapsuleMetaOrThrow(capsuleId);
      if (freshMeta.status !== 'OPEN') break;
      if (deltaBytes > 0 && freshMeta.totalBytes > maxBefore) {
        await this.deleteS3Keys(promotedMedia.map((m) => m.key));
        throw new AppError(
          'QUOTA_EXCEEDED',
          HttpStatus.BAD_REQUEST,
          'Capsule 2 GB storage limit exceeded',
        );
      }
      const nextSeq = freshMeta.stateVersion + 1;

      try {
        await this.aws.ddb.send(
          new TransactWriteCommand({
            TransactItems: [
              ...stagingRecords.map((stg) => ({
                Update: {
                  TableName: this.aws.tableName,
                  Key: { PK: `CAP#${capsuleId}`, SK: `STG#${stg.uploadId}` },
                  UpdateExpression: 'SET #status = :COMMITTED',
                  ConditionExpression: '#status = :ACTIVE AND memberId = :callerId',
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':COMMITTED': 'COMMITTED',
                    ':ACTIVE': 'ACTIVE',
                    ':callerId': callerId,
                  },
                },
              })),
              {
                Put: {
                  TableName: this.aws.tableName,
                  Item: updatedItem,
                  ConditionExpression: 'totalBytes = :expectedOldBytes',
                  ExpressionAttributeValues: {
                    ':expectedOldBytes': expectedOldBytes,
                  },
                },
              },
              {
                Update: {
                  TableName: this.aws.tableName,
                  Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
                  UpdateExpression:
                    'SET updatedAt = :now ADD totalBytes :delta, stateVersion :one',
                  ConditionExpression:
                    deltaBytes > 0
                      ? '#status = :OPEN AND totalBytes <= :maxBefore AND stateVersion = :expectedVer'
                      : '#status = :OPEN AND stateVersion = :expectedVer',
                  ExpressionAttributeNames: { '#status': 'status' },
                  ExpressionAttributeValues: {
                    ':OPEN': 'OPEN',
                    ':now': now,
                    ':delta': deltaBytes,
                    ':one': 1,
                    ':expectedVer': freshMeta.stateVersion,
                    ...(deltaBytes > 0 ? { ':maxBefore': maxBefore } : {}),
                  },
                },
              },
              this.stateMachine.buildSseEventPutItem(
                capsuleId,
                nextSeq,
                'ITEM_UPDATED',
                { item: toWrappedItemStub(updatedItem) },
                now,
              ),
            ],
          }),
        );
        updatedOk = true;
        break;
      } catch (err) {
        if (this.stateMachine.isTransactionCanceled(err)) {
          continue;
        }
        await this.deleteS3Keys(promotedMedia.map((m) => m.key));
        throw err;
      }
    }

    if (!updatedOk) {
      await this.deleteS3Keys(promotedMedia.map((m) => m.key));
      throw new AppError(
        'DUPLICATE_CONFLICT',
        HttpStatus.CONFLICT,
        'Concurrent edit/delete conflict on item',
      );
    }

    await this.deleteS3Keys([...stagingKeysToDelete, ...removedKeys]);
    const mediaWithUrls = await this.presignAuthorMedia(newMediaItems);
    return { item: this.toAuthorItemView(updatedItem, mediaWithUrls) };
  }

  async deleteItem(
    capsuleId: string,
    itemId: string,
    callerId: string,
    callerRole: 'HOST' | 'MEMBER',
  ): Promise<DeleteResponse> {
    const now = Date.now();
    const meta = await this.stateMachine.lazyUnsealCheck(
      await this.security.getCapsuleMetaOrThrow(capsuleId),
    );
    this.security.assertNotSample(meta);

    if (meta.status !== 'OPEN' && meta.status !== 'UNLOCKED') {
      throw new AppError(
        meta.status === 'SEALING' ? 'CAPSULE_SEALING' : 'CAPSULE_SEALED',
        HttpStatus.CONFLICT,
        'Items cannot be deleted while sealed',
      );
    }

    const itemRes = await this.aws.ddb.send(
      new GetCommand({
        TableName: this.aws.tableName,
        Key: { PK: `CAP#${capsuleId}`, SK: `ITEM#${itemId}` },
      }),
    );
    const existing = itemRes.Item as ItemRecord | undefined;
    if (!existing) {
      throw new AppError('CAPSULE_NOT_FOUND', HttpStatus.NOT_FOUND, 'Item not found');
    }

    if (meta.status === 'OPEN' && existing.authorMemberId !== callerId) {
      throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN, 'Only the author can delete this item');
    }
    if (
      meta.status === 'UNLOCKED' &&
      existing.authorMemberId !== callerId &&
      callerRole !== 'HOST'
    ) {
      throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN, 'Forbidden');
    }

    const expectedStatus = meta.status;
    let deleted = false;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const freshMeta = await this.security.getCapsuleMetaOrThrow(capsuleId);
      if (freshMeta.status !== expectedStatus) break;
      const nextSeq = freshMeta.stateVersion + 1;

      const txItems: NonNullable<ConstructorParameters<typeof TransactWriteCommand>[0]['TransactItems']> =
        [
          {
            Delete: {
              TableName: this.aws.tableName,
              Key: { PK: `CAP#${capsuleId}`, SK: `ITEM#${itemId}` },
              ConditionExpression: 'totalBytes = :expectedOldBytes',
              ExpressionAttributeValues: { ':expectedOldBytes': existing.totalBytes },
            },
          },
          {
            Update: {
              TableName: this.aws.tableName,
              Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
              UpdateExpression:
                'SET updatedAt = :now ADD totalBytes :negBytes, itemCount :negOne, stateVersion :one',
              ConditionExpression: '#status = :expectedStatus AND stateVersion = :expectedVer',
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':now': now,
                ':negBytes': -existing.totalBytes,
                ':negOne': -1,
                ':one': 1,
                ':expectedStatus': expectedStatus,
                ':expectedVer': freshMeta.stateVersion,
              },
            },
          },
          this.stateMachine.buildSseEventPutItem(
            capsuleId,
            nextSeq,
            'ITEM_DELETED',
            { itemId },
            now,
          ),
        ];

      if (expectedStatus === 'OPEN') {
        txItems.push({
          Update: {
            TableName: this.aws.tableName,
            Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${existing.authorMemberId}` },
            UpdateExpression: 'ADD dropCount :negOne',
            ConditionExpression: 'dropCount >= :one',
            ExpressionAttributeValues: { ':negOne': -1, ':one': 1 },
          },
        });
      }

      try {
        await this.aws.ddb.send(new TransactWriteCommand({ TransactItems: txItems }));
        deleted = true;
        break;
      } catch (err) {
        if (this.stateMachine.isTransactionCanceled(err)) {
          continue;
        }
        throw err;
      }
    }

    if (!deleted) {
      throw new AppError(
        'DUPLICATE_CONFLICT',
        HttpStatus.CONFLICT,
        'Concurrent item delete conflict',
      );
    }

    await this.deleteS3Keys(existing.mediaItems.map((m) => m.key));
    return { deleted: true };
  }

  async createPrivateNote(
    capsuleId: string,
    callerId: string,
    dto: CreatePrivateNoteRequest,
  ): Promise<{ noteId: string }> {
    const now = Date.now();
    const meta = await this.stateMachine.lazySealCheck(
      await this.security.getCapsuleMetaOrThrow(capsuleId),
    );
    this.security.assertNotSample(meta);

    if (!meta.settings.allowPrivateNotes) {
      throw new AppError(
        'FORBIDDEN',
        HttpStatus.FORBIDDEN,
        'Private notes are disabled for this capsule',
      );
    }
    if (meta.status === 'SEALED' || meta.status === 'UNLOCKED') {
      throw new AppError('CAPSULE_SEALED', HttpStatus.CONFLICT, 'Capsule is sealed');
    }

    const uploadIds = Array.from(new Set(dto.uploadIds ?? []));
    if (meta.status === 'SEALING' && uploadIds.length === 0) {
      throw new AppError(
        'CAPSULE_SEALING',
        HttpStatus.CONFLICT,
        'Capsule is sealing and only pre-existing uploads may finish',
      );
    }

    const recipientMemberIds = await this.assertRecipientsExist(
      capsuleId,
      dto.recipientMemberIds,
    );

    const noteId = ulid();
    const { stagingRecords, promotedMedia, stagingKeysToDelete } =
      await this.promoteStagingUploads(
        capsuleId,
        callerId,
        noteId,
        meta,
        uploadIds,
        expectedCategoryForType(dto.attachmentType),
        ['NOTE'],
        now,
      );

    const actualBytes = promotedMedia.reduce((s, m) => s + m.sizeBytes, 0);
    const maxBefore = CAPSULE_HARD_MAX_BYTES - actualBytes;

    const note: PrivateNoteRecord = {
      PK: `CAP#${capsuleId}`,
      SK: `NOTE#${noteId}`,
      noteId,
      senderMemberId: callerId,
      recipientMemberIds,
      keepVisibleToSender: dto.keepVisibleToSender,
      attachmentType: dto.attachmentType,
      ...(dto.text !== undefined ? { text: dto.text } : {}),
      mediaItems: promotedMedia,
      totalBytes: actualBytes,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await this.aws.ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            ...stagingRecords.map((stg) => ({
              Update: {
                TableName: this.aws.tableName,
                Key: { PK: `CAP#${capsuleId}`, SK: `STG#${stg.uploadId}` },
                UpdateExpression: 'SET #status = :COMMITTED',
                ConditionExpression: '#status = :ACTIVE AND memberId = :callerId',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':COMMITTED': 'COMMITTED',
                  ':ACTIVE': 'ACTIVE',
                  ':callerId': callerId,
                },
              },
            })),
            {
              Put: {
                TableName: this.aws.tableName,
                Item: note,
                ConditionExpression: 'attribute_not_exists(PK)',
              },
            },
            {
              // NEVER bump stateVersion or write EVT# for Private Notes!
              Update: {
                TableName: this.aws.tableName,
                Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
                UpdateExpression:
                  'SET updatedAt = :now ADD totalBytes :bytes, privateNoteCount :one',
                ConditionExpression:
                  '(#status = :OPEN OR (#status = :SEALING AND :now <= sealFinalizeAt)) AND totalBytes <= :maxBefore',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':OPEN': 'OPEN',
                  ':SEALING': 'SEALING',
                  ':now': now,
                  ':bytes': actualBytes,
                  ':one': 1,
                  ':maxBefore': maxBefore,
                },
              },
            },
            {
              Update: {
                TableName: this.aws.tableName,
                Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${callerId}` },
                UpdateExpression: 'ADD privateNoteCount :one',
                ConditionExpression: 'privateNoteCount < :maxNotes',
                ExpressionAttributeValues: {
                  ':one': 1,
                  ':maxNotes': MAX_PRIVATE_NOTES_PER_MEMBER,
                },
              },
            },
          ],
        }),
      );
    } catch (err) {
      await this.deleteS3Keys(promotedMedia.map((m) => m.key));
      if (this.stateMachine.isTransactionCanceled(err)) {
        throw new AppError(
          'QUOTA_EXCEEDED',
          HttpStatus.BAD_REQUEST,
          'Private note quota exceeded or capsule sealed',
        );
      }
      throw err;
    }

    await this.deleteS3Keys(stagingKeysToDelete);
    await this.maybeFinalizeSealing(capsuleId);
    return { noteId };
  }

  async patchPrivateNote(
    capsuleId: string,
    noteId: string,
    callerId: string,
    dto: PatchPrivateNoteRequest,
  ): Promise<{ note: AuthorPrivateNoteView }> {
    const now = Date.now();
    const meta = await this.stateMachine.lazySealCheck(
      await this.security.getCapsuleMetaOrThrow(capsuleId),
    );
    this.security.assertNotSample(meta);

    if (meta.status !== 'OPEN') {
      throw new AppError(
        meta.status === 'SEALING' ? 'CAPSULE_SEALING' : 'CAPSULE_SEALED',
        HttpStatus.CONFLICT,
        'Private notes can only be edited while OPEN',
      );
    }

    const res = await this.aws.ddb.send(
      new GetCommand({
        TableName: this.aws.tableName,
        Key: { PK: `CAP#${capsuleId}`, SK: `NOTE#${noteId}` },
      }),
    );
    const existing = res.Item as PrivateNoteRecord | undefined;
    if (!existing) {
      throw new AppError('CAPSULE_NOT_FOUND', HttpStatus.NOT_FOUND, 'Private note not found');
    }
    if (existing.senderMemberId !== callerId) {
      throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN, 'Only sender can edit private note');
    }

    const expectedOldBytes = existing.totalBytes;
    const nextRecipients = dto.recipientMemberIds
      ? await this.assertRecipientsExist(capsuleId, dto.recipientMemberIds)
      : existing.recipientMemberIds;

    const { keptMedia, removedKeys, addUploadIds, nextText } =
      this.resolvePatchMediaInputs(
        existing.attachmentType,
        existing.mediaItems,
        dto.keepMediaKeys,
        dto.addUploadIds,
        dto.text,
        existing.text,
      );

    const { stagingRecords, promotedMedia, stagingKeysToDelete } =
      await this.promoteStagingUploads(
        capsuleId,
        callerId,
        noteId,
        meta,
        addUploadIds,
        expectedCategoryForType(existing.attachmentType),
        ['NOTE', 'PATCH_ITEM'],
        now,
      );

    const newMediaItems: StoredMediaObject[] = [...keptMedia, ...promotedMedia].map(
      (m, order) => ({ ...m, order }),
    );
    const newTotalBytes = newMediaItems.reduce((s, m) => s + m.sizeBytes, 0);
    const deltaBytes = newTotalBytes - expectedOldBytes;
    const maxBefore =
      deltaBytes > 0 ? CAPSULE_HARD_MAX_BYTES - deltaBytes : CAPSULE_HARD_MAX_BYTES;

    if (deltaBytes > 0) {
      const freshMeta = await this.security.getCapsuleMetaOrThrow(capsuleId);
      if (freshMeta.totalBytes > maxBefore) {
        await this.deleteS3Keys(promotedMedia.map((m) => m.key));
        throw new AppError(
          'QUOTA_EXCEEDED',
          HttpStatus.BAD_REQUEST,
          'Capsule 2 GB storage limit exceeded',
        );
      }
    }

    const updatedNote: PrivateNoteRecord = {
      PK: existing.PK,
      SK: existing.SK,
      noteId: existing.noteId,
      senderMemberId: existing.senderMemberId,
      recipientMemberIds: nextRecipients,
      keepVisibleToSender:
        dto.keepVisibleToSender !== undefined
          ? dto.keepVisibleToSender
          : existing.keepVisibleToSender,
      attachmentType: existing.attachmentType,
      ...(nextText !== undefined ? { text: nextText } : {}),
      mediaItems: newMediaItems,
      totalBytes: newTotalBytes,
      createdAt: existing.createdAt,
      updatedAt: now,
    };

    try {
      await this.aws.ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            ...stagingRecords.map((stg) => ({
              Update: {
                TableName: this.aws.tableName,
                Key: { PK: `CAP#${capsuleId}`, SK: `STG#${stg.uploadId}` },
                UpdateExpression: 'SET #status = :COMMITTED',
                ConditionExpression: '#status = :ACTIVE AND memberId = :callerId',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':COMMITTED': 'COMMITTED',
                  ':ACTIVE': 'ACTIVE',
                  ':callerId': callerId,
                },
              },
            })),
            {
              Put: {
                TableName: this.aws.tableName,
                Item: updatedNote,
                ConditionExpression: 'totalBytes = :expectedOldBytes',
                ExpressionAttributeValues: { ':expectedOldBytes': expectedOldBytes },
              },
            },
            {
              // NEVER bump stateVersion or write EVT# for Private Notes!
              Update: {
                TableName: this.aws.tableName,
                Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
                UpdateExpression: 'SET updatedAt = :now ADD totalBytes :delta',
                ConditionExpression:
                  deltaBytes > 0
                    ? '#status = :OPEN AND totalBytes <= :maxBefore'
                    : '#status = :OPEN',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':OPEN': 'OPEN',
                  ':now': now,
                  ':delta': deltaBytes,
                  ...(deltaBytes > 0 ? { ':maxBefore': maxBefore } : {}),
                },
              },
            },
          ],
        }),
      );
    } catch (err) {
      await this.deleteS3Keys(promotedMedia.map((m) => m.key));
      if (this.stateMachine.isTransactionCanceled(err)) {
        const freshMeta = await this.security.getCapsuleMetaOrThrow(capsuleId);
        if (deltaBytes > 0 && freshMeta.totalBytes > maxBefore) {
          throw new AppError(
            'QUOTA_EXCEEDED',
            HttpStatus.BAD_REQUEST,
            'Capsule 2 GB storage limit exceeded',
          );
        }
        throw new AppError(
          'DUPLICATE_CONFLICT',
          HttpStatus.CONFLICT,
          'Concurrent edit/delete conflict on private note',
        );
      }
      throw err;
    }

    await this.deleteS3Keys([...stagingKeysToDelete, ...removedKeys]);
    const mediaWithUrls = await this.presignAuthorMedia(newMediaItems);
    return { note: this.toAuthorNoteView(updatedNote, mediaWithUrls) };
  }

  async deletePrivateNote(
    capsuleId: string,
    noteId: string,
    callerId: string,
  ): Promise<DeleteResponse> {
    const now = Date.now();
    const meta = await this.stateMachine.lazySealCheck(
      await this.security.getCapsuleMetaOrThrow(capsuleId),
    );
    this.security.assertNotSample(meta);

    if (meta.status !== 'OPEN') {
      throw new AppError(
        meta.status === 'SEALING' ? 'CAPSULE_SEALING' : 'CAPSULE_SEALED',
        HttpStatus.CONFLICT,
        'Private notes cannot be deleted after sealing',
      );
    }

    const res = await this.aws.ddb.send(
      new GetCommand({
        TableName: this.aws.tableName,
        Key: { PK: `CAP#${capsuleId}`, SK: `NOTE#${noteId}` },
      }),
    );
    const existing = res.Item as PrivateNoteRecord | undefined;
    if (!existing) {
      throw new AppError('CAPSULE_NOT_FOUND', HttpStatus.NOT_FOUND, 'Private note not found');
    }
    if (existing.senderMemberId !== callerId) {
      throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN, 'Only sender can delete private note');
    }

    try {
      await this.aws.ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Delete: {
                TableName: this.aws.tableName,
                Key: { PK: `CAP#${capsuleId}`, SK: `NOTE#${noteId}` },
                ConditionExpression: 'totalBytes = :expectedOldBytes',
                ExpressionAttributeValues: { ':expectedOldBytes': existing.totalBytes },
              },
            },
            {
              // NEVER bump stateVersion or write EVT# for Private Notes!
              Update: {
                TableName: this.aws.tableName,
                Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
                UpdateExpression:
                  'SET updatedAt = :now ADD totalBytes :negBytes, privateNoteCount :negOne',
                ConditionExpression: '#status = :OPEN',
                ExpressionAttributeNames: { '#status': 'status' },
                ExpressionAttributeValues: {
                  ':OPEN': 'OPEN',
                  ':now': now,
                  ':negBytes': -existing.totalBytes,
                  ':negOne': -1,
                },
              },
            },
            {
              Update: {
                TableName: this.aws.tableName,
                Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${callerId}` },
                UpdateExpression: 'ADD privateNoteCount :negOne',
                ConditionExpression: 'privateNoteCount >= :one',
                ExpressionAttributeValues: { ':negOne': -1, ':one': 1 },
              },
            },
          ],
        }),
      );
    } catch (err) {
      if (this.stateMachine.isTransactionCanceled(err)) {
        throw new AppError(
          'DUPLICATE_CONFLICT',
          HttpStatus.CONFLICT,
          'Concurrent delete conflict on private note',
        );
      }
      throw err;
    }

    await this.deleteS3Keys(existing.mediaItems.map((m) => m.key));
    return { deleted: true };
  }
}
