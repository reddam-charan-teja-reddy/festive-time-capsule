import { z } from 'zod';
import { MemberRole } from '../enums.js';
import { isValidAnswerPhrase, isValidPin } from '../validation.js';
import { RosterMemberStubSchema } from './capsule.js';

export const MemberSelfSchema = RosterMemberStubSchema.extend({
  hasEmail: z.boolean(),
  privateNoteCount: z.number().int().nonnegative(),
}).strict();
export type MemberSelf = z.infer<typeof MemberSelfSchema>;

export const HostAuthRequestSchema = z
  .object({
    pin: z.string().refine(isValidPin, 'PIN must be 4 to 6 digits'),
  })
  .strict();
export type HostAuthRequest = z.infer<typeof HostAuthRequestSchema>;

export const HostAuthResponseSchema = z
  .object({
    member: RosterMemberStubSchema,
    isHost: z.literal(true),
  })
  .strict();
export type HostAuthResponse = z.infer<typeof HostAuthResponseSchema>;

export const RecoveryQuestionResponseSchema = z
  .object({
    answerQuestion: z.string().min(1),
  })
  .strict();
export type RecoveryQuestionResponse = z.infer<typeof RecoveryQuestionResponseSchema>;

export const HostResetPinRequestSchema = z
  .object({
    answerPhrase: z.string().min(1).max(160),
    newPin: z.string().refine(isValidPin, 'PIN must be 4 to 6 digits'),
    rotateToken: z.boolean().optional(),
  })
  .strict();
export type HostResetPinRequest = z.infer<typeof HostResetPinRequestSchema>;

export const HostResetPinResponseSchema = z
  .object({
    member: RosterMemberStubSchema,
    hostSecretLink: z.string().min(1).optional(),
  })
  .strict();
export type HostResetPinResponse = z.infer<typeof HostResetPinResponseSchema>;

export const ClaimTokenRequestSchema = z
  .object({
    token: z.string().trim().min(16).max(128),
  })
  .strict();
export type ClaimTokenRequest = z.infer<typeof ClaimTokenRequestSchema>;

export const ClaimTokenResponseSchema = z
  .object({
    capsuleId: z.string().min(1),
    slug: z.string().min(1),
    memberId: z.string().min(1),
    role: z.enum(MemberRole),
  })
  .strict();
export type ClaimTokenResponse = z.infer<typeof ClaimTokenResponseSchema>;

export const JoinCapsuleRequestSchema = z
  .object({
    displayName: z.string().trim().min(1).max(40),
    pin: z.string().refine(isValidPin, 'PIN must be 4 to 6 digits'),
    answerQuestion: z.string().trim().min(3).max(160),
    answerPhrase: z
      .string()
      .refine(isValidAnswerPhrase, 'Answer phrase must be 3 to 120 characters'),
    email: z.string().trim().email().max(254).optional(),
  })
  .strict();
export type JoinCapsuleRequest = z.infer<typeof JoinCapsuleRequestSchema>;

export const JoinCapsuleResponseSchema = z
  .object({
    member: RosterMemberStubSchema,
    personalSaveLink: z.string().min(1),
  })
  .strict();
export type JoinCapsuleResponse = z.infer<typeof JoinCapsuleResponseSchema>;

export const ReclaimMemberRequestSchema = z
  .object({
    memberId: z.string().min(1).max(64),
    pin: z.string().refine(isValidPin, 'PIN must be 4 to 6 digits'),
  })
  .strict();
export type ReclaimMemberRequest = z.infer<typeof ReclaimMemberRequestSchema>;

export const ReclaimMemberResponseSchema = z
  .object({
    member: RosterMemberStubSchema,
  })
  .strict();
export type ReclaimMemberResponse = z.infer<typeof ReclaimMemberResponseSchema>;

export const MemberResetPinRequestSchema = z
  .object({
    memberId: z.string().min(1).max(64),
    answerPhrase: z.string().min(1).max(160),
    newPin: z.string().refine(isValidPin, 'PIN must be 4 to 6 digits'),
    rotateToken: z.boolean().optional(),
  })
  .strict();
export type MemberResetPinRequest = z.infer<typeof MemberResetPinRequestSchema>;

export const MemberResetPinResponseSchema = z
  .object({
    member: RosterMemberStubSchema,
    personalSaveLink: z.string().min(1).optional(),
  })
  .strict();
export type MemberResetPinResponse = z.infer<typeof MemberResetPinResponseSchema>;

export const RotateTokenResponseSchema = z
  .object({
    personalSaveLink: z.string().min(1),
  })
  .strict();
export type RotateTokenResponse = z.infer<typeof RotateTokenResponseSchema>;

export const LogoutResponseSchema = z
  .object({
    ok: z.literal(true),
  })
  .strict();
export type LogoutResponse = z.infer<typeof LogoutResponseSchema>;

export const UpdateEmailRequestSchema = z
  .object({
    email: z.string().trim().email().max(254).nullable(),
  })
  .strict();
export type UpdateEmailRequest = z.infer<typeof UpdateEmailRequestSchema>;

export const UpdateEmailResponseSchema = z
  .object({
    hasEmail: z.boolean(),
    personalSaveLink: z.string().min(1).optional(),
  })
  .strict();
export type UpdateEmailResponse = z.infer<typeof UpdateEmailResponseSchema>;

export const UpsertAliasRequestSchema = z
  .object({
    aliasName: z.string().trim().min(1).max(40),
  })
  .strict();
export type UpsertAliasRequest = z.infer<typeof UpsertAliasRequestSchema>;

export const UpsertAliasResponseSchema = z
  .object({
    targetMemberId: z.string().min(1),
    aliasName: z.string().min(1),
  })
  .strict();
export type UpsertAliasResponse = z.infer<typeof UpsertAliasResponseSchema>;

export const DeleteAliasResponseSchema = z
  .object({
    targetMemberId: z.string().min(1),
    removed: z.literal(true),
  })
  .strict();
export type DeleteAliasResponse = z.infer<typeof DeleteAliasResponseSchema>;
