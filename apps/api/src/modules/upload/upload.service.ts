import { randomUUID } from 'node:crypto';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import {
  type AbortUploadResponse,
  CAPSULE_HARD_MAX_BYTES,
  type CompleteUploadRequest,
  type CompleteUploadResponse,
  computeMultipartPartCount,
  MAX_ACTIVE_STAGING_PER_MEMBER,
  MAX_VIDEO_BYTES,
  MULTIPART_PART_SIZE_BYTES,
  MULTIPART_THRESHOLD_BYTES,
  type PartUrlsResponse,
  PRESIGN_PUT_TTL_SEC,
  type PresignUploadRequest,
  type PresignUploadResponse,
  STAGING_EXPIRY_MS,
  STAGING_TTL_SEC,
} from '@festive/shared';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { ulid } from 'ulid';
import { AppError } from '../../common/errors.js';
import { AwsService } from '../aws/aws.service.js';
import type { CapsuleMetaRecord, StagingRecord } from '../aws/types.js';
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

@Injectable()
export class UploadService {
  constructor(
    @Inject(AwsService) private readonly aws: AwsService,
    @Inject(SecurityService) private readonly security: SecurityService,
    @Inject(StateMachineService) private readonly stateMachine: StateMachineService,
  ) {}

  private async queryConsistentActiveStaging(
    capsuleId: string,
    now: number,
  ): Promise<StagingRecord[]> {
    const items = await this.aws.queryAll<StagingRecord>({
      TableName: this.aws.tableName,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :stg)',
      FilterExpression: '#status = :active AND expiresAt > :now',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: {
        ':pk': `CAP#${capsuleId}`,
        ':stg': 'STG#',
        ':active': 'ACTIVE',
        ':now': now,
      },
      ConsistentRead: true,
    });
    return items.sort((a, b) =>
      a.createdAt !== b.createdAt
        ? a.createdAt - b.createdAt
        : a.uploadId.localeCompare(b.uploadId),
    );
  }

  private assertCanModifyExistingStaging(
    meta: CapsuleMetaRecord,
    stg: StagingRecord,
    now: number,
  ): void {
    if (meta.status === 'OPEN') {
      return;
    }
    if (
      meta.status === 'SEALING' &&
      meta.sealingStartedAt !== undefined &&
      meta.sealFinalizeAt !== undefined &&
      stg.createdAt <= meta.sealingStartedAt &&
      now <= meta.sealFinalizeAt
    ) {
      return;
    }
    throw new AppError(
      meta.status === 'SEALING' ? 'CAPSULE_SEALING' : 'CAPSULE_SEALED',
      HttpStatus.CONFLICT,
      'Capsule is no longer accepting upload mutations',
    );
  }

  async presign(
    capsuleId: string,
    memberId: string,
    dto: PresignUploadRequest,
    req: Request,
  ): Promise<PresignUploadResponse> {
    await this.security.checkRateLimit('PRESIGN', req, 20, 60);

    const rawMeta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    this.security.assertNotSample(rawMeta);
    const meta = await this.stateMachine.lazySealCheck(rawMeta);

    if (meta.status === 'SEALING') {
      throw new AppError(
        'CAPSULE_SEALING',
        HttpStatus.CONFLICT,
        'Capsule is sealing and closed to new uploads',
      );
    }
    if (meta.status !== 'OPEN') {
      throw new AppError(
        'CAPSULE_SEALED',
        HttpStatus.CONFLICT,
        'Capsule is sealed',
      );
    }

    const now = Date.now();
    if (dto.kind === 'PATCH_ITEM' && dto.targetId) {
      const [itemRes, noteRes] = await Promise.all([
        this.aws.ddb.send(
          new GetCommand({
            TableName: this.aws.tableName,
            Key: { PK: `CAP#${capsuleId}`, SK: `ITEM#${dto.targetId}` },
          }),
        ),
        this.aws.ddb.send(
          new GetCommand({
            TableName: this.aws.tableName,
            Key: { PK: `CAP#${capsuleId}`, SK: `NOTE#${dto.targetId}` },
          }),
        ),
      ]);
      const targetItem = itemRes.Item as { authorMemberId?: string } | undefined;
      const targetNote = noteRes.Item as { senderMemberId?: string } | undefined;
      if (!targetItem && !targetNote) {
        throw new AppError('CAPSULE_NOT_FOUND', HttpStatus.NOT_FOUND, 'Target item or note not found');
      }
      if (
        (targetItem && targetItem.authorMemberId !== memberId) ||
        (targetNote && targetNote.senderMemberId !== memberId)
      ) {
        throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN, 'Cannot upload media for another member item');
      }
    }
    const mimeType = dto.mimeType.trim().toLowerCase();
    const activeBefore = await this.queryConsistentActiveStaging(capsuleId, now);
    const memberActiveBefore = activeBefore.filter((s) => s.memberId === memberId);
    if (memberActiveBefore.length >= MAX_ACTIVE_STAGING_PER_MEMBER) {
      throw new AppError(
        'QUOTA_EXCEEDED',
        HttpStatus.TOO_MANY_REQUESTS,
        'Maximum 3 concurrent active uploads per member',
      );
    }
    const reservedBytesBefore = activeBefore.reduce((sum, s) => sum + s.declaredBytes, 0);
    if (meta.totalBytes + reservedBytesBefore + dto.sizeBytes > CAPSULE_HARD_MAX_BYTES) {
      throw new AppError(
        'QUOTA_EXCEEDED',
        HttpStatus.BAD_REQUEST,
        'Capsule 2 GB storage limit exceeded',
      );
    }

    const uploadId = ulid();
    const ext = MIME_TO_EXT[mimeType] ?? 'bin';
    const stagingKey = `staging/${capsuleId}/${memberId}/${uploadId}/${randomUUID()}.${ext}`;
    const isMultipart = dto.sizeBytes > MULTIPART_THRESHOLD_BYTES;
    const expiresAt = now + STAGING_EXPIRY_MS;

    let s3UploadId: string | undefined;
    if (isMultipart) {
      const mp = await this.aws.s3.send(
        new CreateMultipartUploadCommand({
          Bucket: this.aws.mediaBucket,
          Key: stagingKey,
          ContentType: mimeType,
        }),
      );
      s3UploadId = mp.UploadId;
    }

    const stgRecord: StagingRecord = {
      PK: `CAP#${capsuleId}`,
      SK: `STG#${uploadId}`,
      uploadId,
      memberId,
      kind: dto.kind,
      mode: isMultipart ? 'MULTIPART' : 'SINGLE',
      ...(dto.targetId ? { targetId: dto.targetId } : {}),
      mediaCategory: dto.mediaCategory,
      mimeType,
      stagingKey,
      declaredBytes: dto.sizeBytes,
      ...(s3UploadId ? { s3UploadId } : {}),
      status: 'ACTIVE',
      createdAt: now,
      expiresAt,
      ttl: Math.floor(now / 1000) + STAGING_TTL_SEC,
    };

    await this.aws.ddb.send(
      new PutCommand({
        TableName: this.aws.tableName,
        Item: stgRecord,
        ConditionExpression: 'attribute_not_exists(PK)',
      }),
    );

    // Deterministic parallel-reservation verification
    const activeAfter = await this.queryConsistentActiveStaging(capsuleId, now);
    const memberRank = activeAfter
      .filter((s) => s.memberId === memberId)
      .findIndex((s) => s.uploadId === uploadId);
    let cumulativeBytes = meta.totalBytes;
    for (const s of activeAfter) {
      cumulativeBytes += s.declaredBytes;
      if (s.uploadId === uploadId) break;
    }

    if (
      memberRank >= MAX_ACTIVE_STAGING_PER_MEMBER ||
      cumulativeBytes > CAPSULE_HARD_MAX_BYTES
    ) {
      await this.rollbackStaging(capsuleId, uploadId, stagingKey, s3UploadId);
      throw new AppError(
        'QUOTA_EXCEEDED',
        memberRank >= MAX_ACTIVE_STAGING_PER_MEMBER
          ? HttpStatus.TOO_MANY_REQUESTS
          : HttpStatus.BAD_REQUEST,
        memberRank >= MAX_ACTIVE_STAGING_PER_MEMBER
          ? 'Maximum 3 concurrent active uploads per member'
          : 'Capsule 2 GB storage limit exceeded',
      );
    }

    if (!isMultipart) {
      const putUrl = await getSignedUrl(
        this.aws.s3,
        new PutObjectCommand({
          Bucket: this.aws.mediaBucket,
          Key: stagingKey,
          ContentType: mimeType,
          ContentLength: dto.sizeBytes,
        }),
        { expiresIn: PRESIGN_PUT_TTL_SEC },
      );
      return {
        uploadId,
        mode: 'SINGLE',
        stagingKey,
        expiresAt,
        putUrl,
      };
    }

    const totalParts = computeMultipartPartCount(dto.sizeBytes);
    const partNumbers = Array.from({ length: totalParts }, (_, idx) => idx + 1);
    const partUrls = await this.signUploadParts(
      stagingKey,
      s3UploadId!,
      partNumbers,
    );

    return {
      uploadId,
      mode: 'MULTIPART',
      stagingKey,
      expiresAt,
      s3UploadId,
      partSizeBytes: MULTIPART_PART_SIZE_BYTES,
      partUrls,
    };
  }

  private async rollbackStaging(
    capsuleId: string,
    uploadId: string,
    stagingKey: string,
    s3UploadId?: string,
  ): Promise<void> {
    await this.aws.ddb
      .send(
        new DeleteCommand({
          TableName: this.aws.tableName,
          Key: { PK: `CAP#${capsuleId}`, SK: `STG#${uploadId}` },
        }),
      )
      .catch(() => undefined);
    if (s3UploadId) {
      await this.aws.s3
        .send(
          new AbortMultipartUploadCommand({
            Bucket: this.aws.mediaBucket,
            Key: stagingKey,
            UploadId: s3UploadId,
          }),
        )
        .catch(() => undefined);
    }
  }

  private async signUploadParts(
    stagingKey: string,
    s3UploadId: string,
    partNumbers: number[],
  ) {
    return Promise.all(
      partNumbers.map(async (partNumber) => ({
        partNumber,
        url: await getSignedUrl(
          this.aws.s3,
          new UploadPartCommand({
            Bucket: this.aws.mediaBucket,
            Key: stagingKey,
            UploadId: s3UploadId,
            PartNumber: partNumber,
          }),
          { expiresIn: PRESIGN_PUT_TTL_SEC },
        ),
      })),
    );
  }

  async getStagingOwnedOrThrow(
    capsuleId: string,
    uploadId: string,
    memberId: string,
  ): Promise<StagingRecord> {
    const res = await this.aws.ddb.send(
      new GetCommand({
        TableName: this.aws.tableName,
        Key: { PK: `CAP#${capsuleId}`, SK: `STG#${uploadId}` },
      }),
    );
    const stg = res.Item as StagingRecord | undefined;
    if (!stg) {
      throw new AppError('VALIDATION_ERROR', HttpStatus.NOT_FOUND, 'Upload not found');
    }
    if (stg.memberId !== memberId) {
      throw new AppError('FORBIDDEN', HttpStatus.FORBIDDEN, 'Upload belongs to another member');
    }
    return stg;
  }

  async getPartUrls(
    capsuleId: string,
    uploadId: string,
    memberId: string,
    partNumbers: number[],
  ): Promise<PartUrlsResponse> {
    const now = Date.now();
    const meta = await this.stateMachine.lazySealCheck(
      await this.security.getCapsuleMetaOrThrow(capsuleId),
    );
    this.security.assertNotSample(meta);

    const stg = await this.getStagingOwnedOrThrow(capsuleId, uploadId, memberId);
    if (stg.status !== 'ACTIVE' || stg.mode !== 'MULTIPART' || !stg.s3UploadId) {
      throw new AppError(
        'VALIDATION_ERROR',
        HttpStatus.BAD_REQUEST,
        'Upload is not an active multipart upload',
      );
    }
    if (stg.expiresAt <= now) {
      throw new AppError(
        'VALIDATION_ERROR',
        HttpStatus.BAD_REQUEST,
        'Upload has expired',
      );
    }
    this.assertCanModifyExistingStaging(meta, stg, now);

    const maxParts = computeMultipartPartCount(stg.declaredBytes);
    for (const p of partNumbers) {
      if (p < 1 || p > maxParts) {
        throw new AppError(
          'VALIDATION_ERROR',
          HttpStatus.BAD_REQUEST,
          `Part number ${p} out of bounds (1..${maxParts})`,
        );
      }
    }

    const partUrls = await this.signUploadParts(
      stg.stagingKey,
      stg.s3UploadId,
      partNumbers,
    );
    return { partUrls };
  }

  async completeMultipart(
    capsuleId: string,
    uploadId: string,
    memberId: string,
    body: CompleteUploadRequest,
  ): Promise<CompleteUploadResponse> {
    const now = Date.now();
    const meta = await this.stateMachine.lazySealCheck(
      await this.security.getCapsuleMetaOrThrow(capsuleId),
    );
    this.security.assertNotSample(meta);

    const stg = await this.getStagingOwnedOrThrow(capsuleId, uploadId, memberId);
    if (stg.status !== 'ACTIVE' || stg.mode !== 'MULTIPART' || !stg.s3UploadId) {
      throw new AppError(
        'VALIDATION_ERROR',
        HttpStatus.BAD_REQUEST,
        'Upload is not an active multipart upload',
      );
    }
    if (stg.expiresAt <= now) {
      throw new AppError(
        'VALIDATION_ERROR',
        HttpStatus.BAD_REQUEST,
        'Upload has expired',
      );
    }
    this.assertCanModifyExistingStaging(meta, stg, now);

    // Server-side ListParts size check before completing multipart upload
    let totalPartBytes = 0;
    let partNumberMarker: string | undefined;
    const listedPartNums = new Set<number>();

    try {
      do {
        const listed = await this.aws.s3.send(
          new ListPartsCommand({
            Bucket: this.aws.mediaBucket,
            Key: stg.stagingKey,
            UploadId: stg.s3UploadId,
            PartNumberMarker: partNumberMarker,
          }),
        );
        for (const p of listed.Parts ?? []) {
          totalPartBytes += p.Size ?? 0;
          if (p.PartNumber !== undefined) {
            listedPartNums.add(p.PartNumber);
          }
        }
        partNumberMarker = listed.IsTruncated ? listed.NextPartNumberMarker : undefined;
      } while (partNumberMarker);
    } catch (err) {
      if ((err as { name?: string }).name === 'NoSuchUpload') {
        throw new AppError(
          'VALIDATION_ERROR',
          HttpStatus.BAD_REQUEST,
          'Multipart upload is already completed or aborted',
        );
      }
      throw err;
    }

    if (
      totalPartBytes <= 0 ||
      totalPartBytes > stg.declaredBytes ||
      totalPartBytes > MAX_VIDEO_BYTES
    ) {
      await this.abortMultipartCleanly(capsuleId, stg);
      throw new AppError(
        'PAYLOAD_TOO_LARGE',
        HttpStatus.PAYLOAD_TOO_LARGE,
        'Uploaded multipart size exceeds declared size or maximum limit',
      );
    }

    const seenPartNums = new Set<number>();
    for (const p of body.parts) {
      if (seenPartNums.has(p.partNumber)) {
        throw new AppError(
          'VALIDATION_ERROR',
          HttpStatus.BAD_REQUEST,
          `Duplicate partNumber ${p.partNumber}`,
        );
      }
      seenPartNums.add(p.partNumber);
    }

    const sortedParts = [...body.parts]
      .sort((a, b) => a.partNumber - b.partNumber)
      .map((p) => ({
        PartNumber: p.partNumber,
        ETag: p.eTag.startsWith('"') ? p.eTag : `"${p.eTag}"`,
      }));

    for (const p of sortedParts) {
      if (!listedPartNums.has(p.PartNumber)) {
        throw new AppError(
          'VALIDATION_ERROR',
          HttpStatus.BAD_REQUEST,
          `Part ${p.PartNumber} not uploaded`,
        );
      }
    }

    try {
      await this.aws.s3.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.aws.mediaBucket,
          Key: stg.stagingKey,
          UploadId: stg.s3UploadId,
          MultipartUpload: { Parts: sortedParts },
        }),
      );
    } catch (err) {
      const errName = (err as { name?: string }).name;
      if (errName === 'InvalidPart' || errName === 'InvalidPartOrder' || errName === 'NoSuchUpload') {
        throw new AppError(
          'VALIDATION_ERROR',
          HttpStatus.BAD_REQUEST,
          `Multipart upload parts invalid or stale (${errName})`,
        );
      }
      throw err;
    }

    const head = await this.aws.s3.send(
      new HeadObjectCommand({
        Bucket: this.aws.mediaBucket,
        Key: stg.stagingKey,
      }),
    );
    const verifiedBytes = Number(head.ContentLength ?? totalPartBytes);
    if (verifiedBytes <= 0 || verifiedBytes > stg.declaredBytes) {
      await this.abortMultipartCleanly(capsuleId, stg);
      await this.aws.s3
        .send(
          new DeleteObjectCommand({
            Bucket: this.aws.mediaBucket,
            Key: stg.stagingKey,
          }),
        )
        .catch(() => undefined);
      throw new AppError(
        'PAYLOAD_TOO_LARGE',
        HttpStatus.PAYLOAD_TOO_LARGE,
        'Completed object exceeds declared size',
      );
    }

    return {
      uploadId: stg.uploadId,
      stagingKey: stg.stagingKey,
      verifiedBytes,
      verifiedMime: stg.mimeType,
    };
  }

  private async abortMultipartCleanly(
    capsuleId: string,
    stg: StagingRecord,
  ): Promise<void> {
    if (stg.s3UploadId) {
      await this.aws.s3
        .send(
          new AbortMultipartUploadCommand({
            Bucket: this.aws.mediaBucket,
            Key: stg.stagingKey,
            UploadId: stg.s3UploadId,
          }),
        )
        .catch(() => undefined);
    }
    await this.aws.ddb
      .send(
        new UpdateCommand({
          TableName: this.aws.tableName,
          Key: { PK: `CAP#${capsuleId}`, SK: `STG#${stg.uploadId}` },
          UpdateExpression: 'SET #status = :aborted',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: { ':aborted': 'ABORTED' },
        }),
      )
      .catch(() => undefined);
  }

  async abortUpload(
    capsuleId: string,
    uploadId: string,
    memberId: string,
  ): Promise<AbortUploadResponse> {
    const meta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    this.security.assertNotSample(meta);

    const stg = await this.getStagingOwnedOrThrow(capsuleId, uploadId, memberId);
    try {
      await this.aws.ddb.send(
        new UpdateCommand({
          TableName: this.aws.tableName,
          Key: { PK: `CAP#${capsuleId}`, SK: `STG#${uploadId}` },
          UpdateExpression: 'SET #status = :aborted',
          ConditionExpression: '#status = :active AND memberId = :memberId',
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':aborted': 'ABORTED',
            ':active': 'ACTIVE',
            ':memberId': memberId,
          },
        }),
      );
    } catch {
      throw new AppError(
        'VALIDATION_ERROR',
        HttpStatus.BAD_REQUEST,
        'Only ACTIVE uploads can be aborted',
      );
    }

    if (stg.mode === 'MULTIPART' && stg.s3UploadId) {
      await this.aws.s3
        .send(
          new AbortMultipartUploadCommand({
            Bucket: this.aws.mediaBucket,
            Key: stg.stagingKey,
            UploadId: stg.s3UploadId,
          }),
        )
        .catch(() => undefined);
    } else {
      await this.aws.s3
        .send(
          new DeleteObjectCommand({
            Bucket: this.aws.mediaBucket,
            Key: stg.stagingKey,
          }),
        )
        .catch(() => undefined);
    }

    return { aborted: true };
  }
}
