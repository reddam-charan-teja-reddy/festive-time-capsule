import type { MediaCategory } from './enums.js';
import {
  ALLOWED_MIME_BY_KIND,
  BLOCKED_MIME_TYPES,
  MAX_ANSWER_PHRASE_LEN,
  MAX_ENTRY_PASSCODE_LEN,
  MIN_ANSWER_PHRASE_LEN,
  MIN_ENTRY_PASSCODE_LEN,
  MIN_UNLOCK_LEAD_MS,
  MULTIPART_PART_SIZE_BYTES,
  PIN_REGEX,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
} from './limits.js';

const ROOM_CODE_CHAR_SET = new Set(ROOM_CODE_ALPHABET.split(''));

const VALID_ISOBMFF_MEDIA_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'M4A ',
  'M4B ',
  'M4V ',
  'qt  ',
  'avc1',
  'hvc1',
  'mp4a',
  'dash',
  '3gp4',
  '3gp5',
  '3gp6',
  '3g2a',
  'f4v ',
  'mmp4',
  'nvr1',
]);

export function normalizePin(raw: string): string {
  return raw.trim();
}

export function isValidPin(raw: string): boolean {
  return PIN_REGEX.test(normalizePin(raw));
}

export function normalizeAnswerPhrase(raw: string): string {
  return raw.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function isValidAnswerPhrase(raw: string): boolean {
  const normalized = normalizeAnswerPhrase(raw);
  return (
    normalized.length >= MIN_ANSWER_PHRASE_LEN &&
    normalized.length <= MAX_ANSWER_PHRASE_LEN
  );
}

export function normalizeEntryPasscode(raw: string): string {
  return raw.normalize('NFKC').trim();
}

export function isValidEntryPasscode(raw: string): boolean {
  const normalized = normalizeEntryPasscode(raw);
  return (
    normalized.length >= MIN_ENTRY_PASSCODE_LEN &&
    normalized.length <= MAX_ENTRY_PASSCODE_LEN
  );
}

export function normalizeRoomCode(raw: string): string {
  return raw.trim().replace(/\s+/g, '').toUpperCase();
}

export function isValidRoomCode(raw: string): boolean {
  const normalized = normalizeRoomCode(raw);
  if (normalized.length !== ROOM_CODE_LENGTH) {
    return false;
  }
  for (const ch of normalized) {
    if (!ROOM_CODE_CHAR_SET.has(ch)) {
      return false;
    }
  }
  return true;
}

export function isValidIanaTimezone(tz: string): boolean {
  const trimmed = tz.trim();
  if (!trimmed) {
    return false;
  }
  try {
    Intl.DateTimeFormat(undefined, { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export interface TimestampValidationInput {
  now: number;
  unlockAt: number;
  sealAt?: number | null;
}

export function validateCapsuleTimestamps(
  input: TimestampValidationInput,
): { valid: true } | { valid: false; reason: string } {
  const { now, unlockAt, sealAt } = input;
  if (!Number.isFinite(unlockAt) || !Number.isFinite(now)) {
    return { valid: false, reason: 'Timestamps must be finite numbers' };
  }
  if (unlockAt < now + MIN_UNLOCK_LEAD_MS) {
    return {
      valid: false,
      reason: 'unlockAt must be at least 55 seconds in the future',
    };
  }
  if (sealAt !== undefined && sealAt !== null) {
    if (!Number.isFinite(sealAt)) {
      return { valid: false, reason: 'sealAt must be a finite number' };
    }
    if (sealAt <= now || sealAt >= unlockAt) {
      return {
        valid: false,
        reason: 'sealAt must be strictly between now and unlockAt',
      };
    }
  }
  return { valid: true };
}

export function isAllowedMimeType(category: MediaCategory, mimeType: string): boolean {
  const normalized = mimeType.trim().toLowerCase();
  if (BLOCKED_MIME_TYPES.has(normalized)) {
    return false;
  }
  const allowed: readonly string[] = ALLOWED_MIME_BY_KIND[category];
  return allowed.includes(normalized);
}

export function computeMultipartPartCount(sizeBytes: number): number {
  if (sizeBytes <= 0) {
    return 0;
  }
  return Math.ceil(sizeBytes / MULTIPART_PART_SIZE_BYTES);
}

function matchesAscii(bytes: Uint8Array, offset: number, ascii: string): boolean {
  if (bytes.length < offset + ascii.length) {
    return false;
  }
  for (let i = 0; i < ascii.length; i += 1) {
    if (bytes[offset + i] !== ascii.charCodeAt(i)) {
      return false;
    }
  }
  return true;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  if (bytes.length < offset + length) {
    return '';
  }
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
}

function looksLikeTextMarkup(bytes: Uint8Array): boolean {
  const head = readAscii(bytes, 0, Math.min(bytes.length, 64))
    .trimStart()
    .toLowerCase();
  return (
    head.startsWith('<svg') ||
    head.startsWith('<!doctype') ||
    head.startsWith('<html') ||
    head.startsWith('<?xml') ||
    head.startsWith('<script')
  );
}

export function verifyMagicBytes(mimeType: string, bytes: Uint8Array): boolean {
  const normalized = mimeType.trim().toLowerCase();
  if (BLOCKED_MIME_TYPES.has(normalized) || bytes.length === 0 || looksLikeTextMarkup(bytes)) {
    return false;
  }

  switch (normalized) {
    case 'image/jpeg':
      return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

    case 'image/png':
      return (
        bytes.length >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );

    case 'image/webp':
      return matchesAscii(bytes, 0, 'RIFF') && matchesAscii(bytes, 8, 'WEBP');

    case 'audio/webm':
    case 'video/webm':
      return (
        bytes.length >= 4 &&
        bytes[0] === 0x1a &&
        bytes[1] === 0x45 &&
        bytes[2] === 0xdf &&
        bytes[3] === 0xa3
      );

    case 'audio/mp4':
    case 'video/mp4':
    case 'video/quicktime': {
      if (bytes.length < 12 || !matchesAscii(bytes, 4, 'ftyp')) {
        return false;
      }
      const majorBrand = readAscii(bytes, 8, 4);
      return VALID_ISOBMFF_MEDIA_BRANDS.has(majorBrand);
    }

    case 'audio/ogg':
      return matchesAscii(bytes, 0, 'OggS');

    case 'audio/wav':
      return matchesAscii(bytes, 0, 'RIFF') && matchesAscii(bytes, 8, 'WAVE');

    case 'audio/mpeg':
      return (
        matchesAscii(bytes, 0, 'ID3') ||
        (bytes.length >= 2 &&
          bytes[0] === 0xff &&
          (bytes[1] === 0xfb || bytes[1] === 0xf3 || bytes[1] === 0xf2 || bytes[1] === 0xfa))
      );

    default:
      return false;
  }
}

export function resolveDisplayName(
  memberId: string,
  aliases: Record<string, string>,
  members: ReadonlyArray<{ memberId: string; displayName: string }>,
): string {
  const alias = aliases[memberId];
  if (alias && alias.trim().length > 0) {
    return alias;
  }
  const member = members.find((m) => m.memberId === memberId);
  return member?.displayName ?? 'Guest';
}
