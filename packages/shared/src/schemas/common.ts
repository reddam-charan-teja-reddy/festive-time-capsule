import { z } from 'zod';
import { ErrorCode } from '../enums.js';

export const ApiErrorDetailsSchema = z
  .object({
    retryAfterSec: z.number().int().nonnegative().optional(),
    attemptsRemaining: z.number().int().nonnegative().optional(),
    activeUploaders: z.array(z.string()).optional(),
  })
  .strict();

export const ApiErrorResponseSchema = z
  .object({
    code: z.enum(ErrorCode),
    message: z.string(),
    details: ApiErrorDetailsSchema.optional(),
  })
  .strict();
export type ApiErrorResponse = z.infer<typeof ApiErrorResponseSchema>;

export const HealthResponseSchema = z
  .object({
    ok: z.literal(true),
    serverNow: z.number().int(),
    deps: z
      .object({
        ddb: z.enum(['ok', 'error']),
        s3: z.enum(['ok', 'error']),
      })
      .strict(),
  })
  .strict();
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const AuthorMediaItemSchema = z
  .object({
    key: z.string().min(1),
    mimeType: z.string().min(1),
    sizeBytes: z.number().int().nonnegative(),
    order: z.number().int().nonnegative(),
    previewUrl: z.string().url().optional(),
  })
  .strict();
export type AuthorMediaItem = z.infer<typeof AuthorMediaItemSchema>;

export const RevealedMediaItemSchema = z
  .object({
    key: z.string().min(1),
    mimeType: z.string().min(1),
    sizeBytes: z.number().int().nonnegative(),
    order: z.number().int().nonnegative(),
    url: z.string().url(),
  })
  .strict();
export type RevealedMediaItem = z.infer<typeof RevealedMediaItemSchema>;
