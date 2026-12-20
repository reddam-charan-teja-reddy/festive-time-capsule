import { z } from 'zod';
import { MediaCategory, UploadKind, UploadMode } from '../enums.js';
import { MAX_MULTIPART_PARTS, getMaxBytesForMediaCategory } from '../limits.js';
import { isAllowedMimeType } from '../validation.js';

export const PresignUploadRequestSchema = z
  .object({
    kind: z.enum(UploadKind),
    targetId: z.string().min(1).max(64).optional(),
    mediaCategory: z.enum(MediaCategory),
    mimeType: z.string().trim().min(1).max(120),
    sizeBytes: z.number().int().positive(),
    filenameHint: z.string().trim().max(120).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (!isAllowedMimeType(val.mediaCategory, val.mimeType)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['mimeType'],
        message: `MIME type ${val.mimeType} is not allowed for ${val.mediaCategory}`,
      });
    }
    const maxBytes = getMaxBytesForMediaCategory(val.mediaCategory);
    if (val.sizeBytes > maxBytes) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sizeBytes'],
        message: `sizeBytes exceeds max ${maxBytes} for ${val.mediaCategory}`,
      });
    }
    if (val.kind === 'PATCH_ITEM' && !val.targetId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['targetId'],
        message: 'targetId is required when kind is PATCH_ITEM',
      });
    }
  });
export type PresignUploadRequest = z.infer<typeof PresignUploadRequestSchema>;

export const PresignedPartUrlSchema = z
  .object({
    partNumber: z.number().int().min(1).max(MAX_MULTIPART_PARTS),
    url: z.string().url(),
  })
  .strict();
export type PresignedPartUrl = z.infer<typeof PresignedPartUrlSchema>;

export const PresignUploadResponseSchema = z
  .object({
    uploadId: z.string().min(1),
    mode: z.enum(UploadMode),
    stagingKey: z.string().min(1),
    expiresAt: z.number().int().positive(),
    putUrl: z.string().url().optional(),
    s3UploadId: z.string().min(1).optional(),
    partSizeBytes: z.number().int().positive().optional(),
    partUrls: z.array(PresignedPartUrlSchema).optional(),
  })
  .strict();
export type PresignUploadResponse = z.infer<typeof PresignUploadResponseSchema>;

export const PartUrlsRequestSchema = z
  .object({
    partNumbers: z
      .array(z.number().int().min(1).max(MAX_MULTIPART_PARTS))
      .min(1)
      .max(MAX_MULTIPART_PARTS),
  })
  .strict();
export type PartUrlsRequest = z.infer<typeof PartUrlsRequestSchema>;

export const PartUrlsResponseSchema = z
  .object({
    partUrls: z.array(PresignedPartUrlSchema),
  })
  .strict();
export type PartUrlsResponse = z.infer<typeof PartUrlsResponseSchema>;

export const CompleteUploadPartSchema = z
  .object({
    partNumber: z.number().int().min(1).max(MAX_MULTIPART_PARTS),
    eTag: z.string().trim().min(1).max(128),
  })
  .strict();

export const CompleteUploadRequestSchema = z
  .object({
    parts: z.array(CompleteUploadPartSchema).min(1).max(MAX_MULTIPART_PARTS),
  })
  .strict();
export type CompleteUploadRequest = z.infer<typeof CompleteUploadRequestSchema>;

export const CompleteUploadResponseSchema = z
  .object({
    uploadId: z.string().min(1),
    stagingKey: z.string().min(1),
    verifiedBytes: z.number().int().positive(),
    verifiedMime: z.string().min(1),
  })
  .strict();
export type CompleteUploadResponse = z.infer<typeof CompleteUploadResponseSchema>;

export const AbortUploadResponseSchema = z
  .object({
    aborted: z.literal(true),
  })
  .strict();
export type AbortUploadResponse = z.infer<typeof AbortUploadResponseSchema>;
