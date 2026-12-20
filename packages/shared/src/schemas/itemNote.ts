import { z } from 'zod';
import { ContributionType, PrivateNoteAttachmentType } from '../enums.js';
import { MAX_PHOTOS_PER_DROP, MAX_PRIVATE_NOTE_RECIPIENTS } from '../limits.js';
import { AuthorMediaItemSchema } from './common.js';
import { MemberSelfSchema } from './authMember.js';

export const AuthorItemViewSchema = z
  .object({
    itemId: z.string().min(1),
    authorMemberId: z.string().min(1),
    creditedName: z.string().optional(),
    type: z.enum(ContributionType),
    text: z.string().optional(),
    targetName: z.string().optional(),
    mediaItems: z.array(AuthorMediaItemSchema),
    totalBytes: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type AuthorItemView = z.infer<typeof AuthorItemViewSchema>;

export const CreateItemRequestSchema = z
  .object({
    type: z.enum(ContributionType),
    text: z.string().trim().min(1).max(2000).optional(),
    targetName: z.string().trim().min(1).max(80).optional(),
    creditedName: z.string().trim().min(1).max(40).optional(),
    uploadIds: z.array(z.string().min(1).max(64)).max(MAX_PHOTOS_PER_DROP).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const count = val.uploadIds?.length ?? 0;
    if (val.type === 'PREDICTION') {
      if (!val.text || val.text.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['text'],
          message: 'text is required for PREDICTION items',
        });
      }
      if (count > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['uploadIds'],
          message: 'PREDICTION items cannot include uploadIds',
        });
      }
    } else if (val.type === 'VOICE' || val.type === 'VIDEO') {
      if (count !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['uploadIds'],
          message: `${val.type} items require exactly 1 uploadId`,
        });
      }
    } else if (val.type === 'PHOTO_SET') {
      if (count < 1 || count > MAX_PHOTOS_PER_DROP) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['uploadIds'],
          message: `PHOTO_SET items require 1 to ${MAX_PHOTOS_PER_DROP} uploadIds`,
        });
      }
    }
  });
export type CreateItemRequest = z.infer<typeof CreateItemRequestSchema>;

export const CreateItemResponseSchema = z
  .object({
    item: AuthorItemViewSchema,
  })
  .strict();
export type CreateItemResponse = z.infer<typeof CreateItemResponseSchema>;

export const PatchItemRequestSchema = z
  .object({
    text: z.string().trim().max(2000).optional(),
    targetName: z.string().trim().max(80).optional(),
    creditedName: z.string().trim().max(40).optional(),
    keepMediaKeys: z.array(z.string().min(1).max(256)).max(MAX_PHOTOS_PER_DROP).optional(),
    addUploadIds: z.array(z.string().min(1).max(64)).max(MAX_PHOTOS_PER_DROP).optional(),
  })
  .strict();
export type PatchItemRequest = z.infer<typeof PatchItemRequestSchema>;

export const PatchItemResponseSchema = z
  .object({
    item: AuthorItemViewSchema,
  })
  .strict();
export type PatchItemResponse = z.infer<typeof PatchItemResponseSchema>;

export const AuthorPrivateNoteViewSchema = z
  .object({
    noteId: z.string().min(1),
    senderMemberId: z.string().min(1),
    recipientMemberIds: z.array(z.string().min(1)),
    keepVisibleToSender: z.boolean(),
    attachmentType: z.enum(PrivateNoteAttachmentType),
    text: z.string().optional(),
    mediaItems: z.array(AuthorMediaItemSchema),
    totalBytes: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();
export type AuthorPrivateNoteView = z.infer<typeof AuthorPrivateNoteViewSchema>;

export const CreatePrivateNoteRequestSchema = z
  .object({
    recipientMemberIds: z
      .array(z.string().min(1).max(64))
      .min(1)
      .max(MAX_PRIVATE_NOTE_RECIPIENTS),
    keepVisibleToSender: z.boolean(),
    attachmentType: z.enum(PrivateNoteAttachmentType),
    text: z.string().trim().min(1).max(2000).optional(),
    uploadIds: z.array(z.string().min(1).max(64)).max(MAX_PHOTOS_PER_DROP).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    const count = val.uploadIds?.length ?? 0;
    if (val.attachmentType === 'TEXT') {
      if (!val.text || val.text.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['text'],
          message: 'text is required for TEXT private notes',
        });
      }
      if (count > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['uploadIds'],
          message: 'TEXT private notes cannot include uploadIds',
        });
      }
    } else if (val.attachmentType === 'VOICE' || val.attachmentType === 'VIDEO') {
      if (count !== 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['uploadIds'],
          message: `${val.attachmentType} private notes require exactly 1 uploadId`,
        });
      }
    } else if (val.attachmentType === 'PHOTO_SET') {
      if (count < 1 || count > MAX_PHOTOS_PER_DROP) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['uploadIds'],
          message: `PHOTO_SET private notes require 1 to ${MAX_PHOTOS_PER_DROP} uploadIds`,
        });
      }
    }
  });
export type CreatePrivateNoteRequest = z.infer<typeof CreatePrivateNoteRequestSchema>;

export const CreatePrivateNoteResponseSchema = z
  .object({
    noteId: z.string().min(1),
  })
  .strict();
export type CreatePrivateNoteResponse = z.infer<typeof CreatePrivateNoteResponseSchema>;

export const PatchPrivateNoteRequestSchema = z
  .object({
    recipientMemberIds: z
      .array(z.string().min(1).max(64))
      .min(1)
      .max(MAX_PRIVATE_NOTE_RECIPIENTS)
      .optional(),
    keepVisibleToSender: z.boolean().optional(),
    text: z.string().trim().max(2000).optional(),
    keepMediaKeys: z.array(z.string().min(1).max(256)).max(MAX_PHOTOS_PER_DROP).optional(),
    addUploadIds: z.array(z.string().min(1).max(64)).max(MAX_PHOTOS_PER_DROP).optional(),
  })
  .strict();
export type PatchPrivateNoteRequest = z.infer<typeof PatchPrivateNoteRequestSchema>;

export const PatchPrivateNoteResponseSchema = z
  .object({
    note: AuthorPrivateNoteViewSchema,
  })
  .strict();
export type PatchPrivateNoteResponse = z.infer<typeof PatchPrivateNoteResponseSchema>;

export const DeleteResponseSchema = z
  .object({
    deleted: z.literal(true),
  })
  .strict();
export type DeleteResponse = z.infer<typeof DeleteResponseSchema>;

export const MeResponseSchema = z
  .object({
    member: MemberSelfSchema,
    aliases: z.record(z.string(), z.string()),
    ownItems: z.array(AuthorItemViewSchema),
    ownPrivateNotes: z.array(AuthorPrivateNoteViewSchema),
  })
  .strict();
export type MeResponse = z.infer<typeof MeResponseSchema>;
