import { z } from 'zod';
import {
  ContributionType,
  PrivateNoteAttachmentType,
  SseEventType,
  VoteVerdict,
} from '../enums.js';
import { isValidPin } from '../validation.js';
import { CapsulePublicMetaSchema, RosterMemberStubSchema } from './capsule.js';
import { RevealedMediaItemSchema } from './common.js';

export const RevealedItemSchema = z
  .object({
    itemId: z.string().min(1),
    authorMemberId: z.string().min(1),
    creditedName: z.string().optional(),
    type: z.enum(ContributionType),
    text: z.string().optional(),
    targetName: z.string().optional(),
    mediaItems: z.array(RevealedMediaItemSchema),
    spotOnCount: z.number().int().nonnegative(),
    notEvenCloseCount: z.number().int().nonnegative(),
    myVote: z.enum(VoteVerdict).nullable(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type RevealedItem = z.infer<typeof RevealedItemSchema>;

export const RevealedPrivateNoteSchema = z
  .object({
    noteId: z.string().min(1),
    senderMemberId: z.string().min(1),
    recipientMemberIds: z.array(z.string().min(1)),
    keepVisibleToSender: z.boolean(),
    attachmentType: z.enum(PrivateNoteAttachmentType),
    text: z.string().optional(),
    mediaItems: z.array(RevealedMediaItemSchema),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type RevealedPrivateNote = z.infer<typeof RevealedPrivateNoteSchema>;

export const OracleLeaderboardEntrySchema = z
  .object({
    memberId: z.string().min(1),
    displayName: z.string().min(1),
    spotOnVotes: z.number().int().nonnegative(),
    totalVotes: z.number().int().nonnegative(),
  })
  .strict();
export type OracleLeaderboardEntry = z.infer<typeof OracleLeaderboardEntrySchema>;

export const RevealResponseSchema = z
  .object({
    capsule: CapsulePublicMetaSchema,
    serverNow: z.number().int(),
    members: z.array(RosterMemberStubSchema),
    items: z.array(RevealedItemSchema),
    privateNotes: z.array(RevealedPrivateNoteSchema),
    oracleLeaderboard: z.array(OracleLeaderboardEntrySchema),
  })
  .strict();
export type RevealResponse = z.infer<typeof RevealResponseSchema>;

export const SampleCapsuleResponseSchema = RevealResponseSchema.extend({
  demoCredentials: z
    .object({
      sampleRecipientName: z.string().min(1),
      samplePin: z.string().refine(isValidPin, 'PIN must be 4 to 6 digits'),
    })
    .strict(),
}).strict();
export type SampleCapsuleResponse = z.infer<typeof SampleCapsuleResponseSchema>;

export const VoteRequestSchema = z
  .object({
    verdict: z.enum(VoteVerdict),
  })
  .strict();
export type VoteRequest = z.infer<typeof VoteRequestSchema>;

export const VoteResponseSchema = z
  .object({
    itemId: z.string().min(1),
    myVote: z.enum(VoteVerdict),
    spotOnCount: z.number().int().nonnegative(),
    notEvenCloseCount: z.number().int().nonnegative(),
  })
  .strict();
export type VoteResponse = z.infer<typeof VoteResponseSchema>;

export const SseEventRecordSchema = z
  .object({
    seq: z.number().int().nonnegative(),
    type: z.enum(SseEventType),
    payload: z.record(z.string(), z.unknown()),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type SseEventRecord = z.infer<typeof SseEventRecordSchema>;
