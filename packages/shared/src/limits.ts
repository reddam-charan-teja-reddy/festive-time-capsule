import type { MediaCategory } from './enums.js';

export const PIN_REGEX = /^\d{4,6}$/;
export const ROOM_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const ROOM_CODE_LENGTH = 6;

export const MIN_ANSWER_PHRASE_LEN = 3;
export const MAX_ANSWER_PHRASE_LEN = 120;

export const MIN_ENTRY_PASSCODE_LEN = 4;
export const MAX_ENTRY_PASSCODE_LEN = 64;

export const MAX_VOICE_BYTES = 40 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 250 * 1024 * 1024;
export const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
export const MAX_PHOTOS_PER_DROP = 10;

export const MULTIPART_THRESHOLD_BYTES = 20 * 1024 * 1024;
export const MULTIPART_PART_SIZE_BYTES = 5 * 1024 * 1024;
export const MAX_MULTIPART_PARTS = 50;

export const MAX_DROPS_PER_MEMBER_DEFAULT = 15;
export const MIN_DROPS_PER_MEMBER = 1;
export const MAX_DROPS_PER_MEMBER_LIMIT = 30;
export const MAX_PRIVATE_NOTES_PER_MEMBER = 20;
export const MAX_PRIVATE_NOTE_RECIPIENTS = 20;
export const MAX_ACTIVE_STAGING_PER_MEMBER = 3;

export const CAPSULE_SOFT_WARN_BYTES = 1024 * 1024 * 1024;
export const CAPSULE_HARD_MAX_BYTES = 2 * 1024 * 1024 * 1024;

export const SEALING_GRACE_MS = 90_000;
export const SEALING_NO_ACTIVE_MS = 5_000;
export const MIN_UNLOCK_LEAD_MS = 55_000;

export const PRESIGN_PUT_TTL_SEC = 900;
export const PRESIGN_GET_TTL_SEC = 900;
export const STAGING_EXPIRY_MS = 900_000;
export const STAGING_TTL_SEC = 86_400;
export const EVT_TTL_SEC = 3_600;

export const LOCKOUT_MAX_ATTEMPTS = 5;
export const LOCKOUT_COOLDOWN_MS = 900_000;
export const PRESENCE_BROADCAST_INTERVAL_MS = 45_000;

export const ALLOWED_MIME_BY_KIND = {
  VOICE: ['audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav'],
  VIDEO: ['video/mp4', 'video/webm', 'video/quicktime'],
  PHOTO: ['image/jpeg', 'image/png', 'image/webp'],
} as const satisfies Record<MediaCategory, readonly string[]>;

export const BLOCKED_MIME_TYPES = new Set<string>([
  'image/svg+xml',
  'text/html',
  'application/javascript',
  'text/javascript',
  'application/octet-stream',
  'application/xml',
  'text/xml',
]);

export function getMaxBytesForMediaCategory(category: MediaCategory): number {
  switch (category) {
    case 'VOICE':
      return MAX_VOICE_BYTES;
    case 'VIDEO':
      return MAX_VIDEO_BYTES;
    case 'PHOTO':
      return MAX_PHOTO_BYTES;
  }
}
