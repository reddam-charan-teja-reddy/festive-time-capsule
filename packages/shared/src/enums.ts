export const CapsuleStatus = ['OPEN', 'SEALING', 'SEALED', 'UNLOCKED'] as const;
export type CapsuleStatus = (typeof CapsuleStatus)[number];

export const ThemePreset = [
  'CHRISTMAS_HEARTH',
  'NEW_YEAR_MIDNIGHT',
  'LOHRI_BONFIRE',
  'PONGAL_HARVEST',
  'CUSTOM',
] as const;
export type ThemePreset = (typeof ThemePreset)[number];

export const ContributionType = ['VOICE', 'VIDEO', 'PHOTO_SET', 'PREDICTION'] as const;
export type ContributionType = (typeof ContributionType)[number];

export const PrivateNoteAttachmentType = ['TEXT', 'VOICE', 'VIDEO', 'PHOTO_SET'] as const;
export type PrivateNoteAttachmentType = (typeof PrivateNoteAttachmentType)[number];

export const MemberRole = ['HOST', 'MEMBER'] as const;
export type MemberRole = (typeof MemberRole)[number];

export const VoteVerdict = ['SPOT_ON', 'NOT_EVEN_CLOSE'] as const;
export type VoteVerdict = (typeof VoteVerdict)[number];

export const MediaCategory = ['VOICE', 'VIDEO', 'PHOTO'] as const;
export type MediaCategory = (typeof MediaCategory)[number];

export const UploadKind = ['ITEM', 'NOTE', 'PATCH_ITEM'] as const;
export type UploadKind = (typeof UploadKind)[number];

export const UploadMode = ['SINGLE', 'MULTIPART'] as const;
export type UploadMode = (typeof UploadMode)[number];

export const SseEventType = [
  'SYNC_SNAPSHOT',
  'MEMBER_JOINED',
  'PRESENCE_UPDATED',
  'ITEM_ADDED',
  'ITEM_UPDATED',
  'ITEM_DELETED',
  'SEAL_EXTENDED',
  'AUTO_SEAL_SKIPPED_EMPTY',
  'SEALING',
  'CAPSULE_SEALED',
  'CAPSULE_UNLOCKED',
  'VOTE_UPDATED',
] as const;
export type SseEventType = (typeof SseEventType)[number];

export const ErrorCode = [
  'VALIDATION_ERROR',
  'CAPSULE_NOT_FOUND',
  'PASSCODE_REQUIRED',
  'INVALID_PASSCODE',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'SAMPLE_READ_ONLY',
  'CAPSULE_SEALING',
  'CAPSULE_SEALED',
  'CAPSULE_LOCKED',
  'EMPTY_CAPSULE',
  'ACTIVE_UPLOADS_IN_PROGRESS',
  'QUOTA_EXCEEDED',
  'INVALID_MIME',
  'MAGIC_BYTE_MISMATCH',
  'PAYLOAD_TOO_LARGE',
  'PIN_LOCKED',
  'ANSWER_LOCKED',
  'PASSCODE_LOCKED',
  'RATE_LIMITED',
  'INVALID_CREDENTIALS',
  'DUPLICATE_CONFLICT',
] as const;
export type ErrorCode = (typeof ErrorCode)[number];
