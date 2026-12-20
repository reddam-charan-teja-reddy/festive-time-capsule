import { z } from 'zod';
import {
  CapsuleStatus,
  ContributionType,
  MemberRole,
  ThemePreset,
} from '../enums.js';
import { MAX_DROPS_PER_MEMBER_LIMIT, MIN_DROPS_PER_MEMBER } from '../limits.js';
import {
  isValidAnswerPhrase,
  isValidEntryPasscode,
  isValidIanaTimezone,
  isValidPin,
} from '../validation.js';

export const CreateCapsuleRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(120),
    theme: z.enum(ThemePreset),
    customThemeLabel: z.string().trim().min(1).max(60).optional(),
    sealAt: z.number().int().positive().nullable().optional(),
    unlockAt: z.number().int().positive(),
    isDemoMode: z.boolean().optional(),
    occasionTimezone: z
      .string()
      .trim()
      .refine(isValidIanaTimezone, 'Invalid IANA timezone'),
    allowedTypes: z.array(z.enum(ContributionType)).min(1).max(ContributionType.length),
    allowPrivateNotes: z.boolean(),
    maxDropsPerMember: z
      .number()
      .int()
      .min(MIN_DROPS_PER_MEMBER)
      .max(MAX_DROPS_PER_MEMBER_LIMIT),
    entryPasscode: z
      .string()
      .refine(isValidEntryPasscode, 'Entry passcode must be 4 to 64 characters')
      .optional(),
    hostDisplayName: z.string().trim().min(1).max(40),
    hostPin: z.string().refine(isValidPin, 'PIN must be 4 to 6 digits'),
    hostAnswerQuestion: z.string().trim().min(3).max(160),
    hostAnswerPhrase: z
      .string()
      .refine(isValidAnswerPhrase, 'Answer phrase must be 3 to 120 characters'),
    hostEmail: z.string().trim().email().max(254).optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (new Set(val.allowedTypes).size !== val.allowedTypes.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['allowedTypes'],
        message: 'allowedTypes must not contain duplicates',
      });
    }
    if (val.theme === 'CUSTOM' && (!val.customThemeLabel || val.customThemeLabel.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['customThemeLabel'],
        message: 'customThemeLabel is required when theme is CUSTOM',
      });
    }
  });
export type CreateCapsuleRequest = z.infer<typeof CreateCapsuleRequestSchema>;

export const RosterMemberStubSchema = z
  .object({
    memberId: z.string().min(1),
    role: z.enum(MemberRole),
    displayName: z.string().min(1),
    isOnline: z.boolean(),
    lastSeenAt: z.number().int().nonnegative(),
    dropCount: z.number().int().nonnegative(),
    joinedAt: z.number().int().nonnegative(),
  })
  .strict();
export type RosterMemberStub = z.infer<typeof RosterMemberStubSchema>;

export const WrappedItemStubSchema = z
  .object({
    itemId: z.string().min(1),
    authorMemberId: z.string().min(1),
    creditedName: z.string().optional(),
    type: z.enum(ContributionType),
    mediaCount: z.number().int().nonnegative(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type WrappedItemStub = z.infer<typeof WrappedItemStubSchema>;

export const CapsulePublicMetaSchema = z
  .object({
    capsuleId: z.string().min(1),
    slug: z.string().min(1),
    roomCode: z.string().length(6),
    title: z.string().min(1),
    theme: z.enum(ThemePreset),
    customThemeLabel: z.string().optional(),
    status: z.enum(CapsuleStatus),
    sealAt: z.number().int().nullable(),
    unlockAt: z.number().int(),
    sealingStartedAt: z.number().int().optional(),
    sealFinalizeAt: z.number().int().optional(),
    sealedAt: z.number().int().optional(),
    unlockedAt: z.number().int().optional(),
    occasionTimezone: z.string().min(1),
    hostMemberId: z.string().min(1),
    settings: z
      .object({
        allowedTypes: z.array(z.enum(ContributionType)),
        allowPrivateNotes: z.boolean(),
        maxDropsPerMember: z.number().int(),
        requiresPasscode: z.boolean(),
      })
      .strict(),
    itemCount: z.number().int().nonnegative(),
    totalBytes: z.number().int().nonnegative().optional(),
    stateVersion: z.number().int().positive(),
    isSample: z.boolean(),
    createdAt: z.number().int().nonnegative(),
  })
  .strict();
export type CapsulePublicMeta = z.infer<typeof CapsulePublicMetaSchema>;

export const CapsulePublicViewSchema = z
  .object({
    capsule: CapsulePublicMetaSchema,
    serverNow: z.number().int(),
    members: z.array(RosterMemberStubSchema),
    items: z.array(WrappedItemStubSchema),
  })
  .strict();
export type CapsulePublicView = z.infer<typeof CapsulePublicViewSchema>;

export const CreateCapsuleResponseSchema = z
  .object({
    capsule: CapsulePublicMetaSchema,
    member: RosterMemberStubSchema,
    hostSecretLink: z.string().min(1),
  })
  .strict();
export type CreateCapsuleResponse = z.infer<typeof CreateCapsuleResponseSchema>;

export const ResolveCapsuleResponseSchema = z
  .object({
    capsuleId: z.string().min(1),
    slug: z.string().min(1),
    title: z.string().min(1),
    theme: z.enum(ThemePreset),
    status: z.enum(CapsuleStatus),
    requiresPasscode: z.boolean(),
    hasPasscodeClearance: z.boolean(),
  })
  .strict();
export type ResolveCapsuleResponse = z.infer<typeof ResolveCapsuleResponseSchema>;

export const VerifyPasscodeRequestSchema = z
  .object({
    entryPasscode: z.string().min(1).max(64),
  })
  .strict();
export type VerifyPasscodeRequest = z.infer<typeof VerifyPasscodeRequestSchema>;

export const VerifyPasscodeResponseSchema = z
  .object({
    ok: z.literal(true),
  })
  .strict();
export type VerifyPasscodeResponse = z.infer<typeof VerifyPasscodeResponseSchema>;

export const ExtendSealRequestSchema = z
  .object({
    sealAt: z.number().int().positive().nullable(),
  })
  .strict();
export type ExtendSealRequest = z.infer<typeof ExtendSealRequestSchema>;

export const ExtendSealResponseSchema = z
  .object({
    sealAt: z.number().int().nullable(),
    stateVersion: z.number().int().positive(),
  })
  .strict();
export type ExtendSealResponse = z.infer<typeof ExtendSealResponseSchema>;

export const SealCapsuleRequestSchema = z
  .object({
    confirmGrace: z.boolean().optional(),
  })
  .strict();
export type SealCapsuleRequest = z.infer<typeof SealCapsuleRequestSchema>;

export const SealCapsuleResponseSchema = z
  .object({
    status: z.literal('SEALING'),
    sealFinalizeAt: z.number().int(),
    stateVersion: z.number().int().positive(),
  })
  .strict();
export type SealCapsuleResponse = z.infer<typeof SealCapsuleResponseSchema>;
