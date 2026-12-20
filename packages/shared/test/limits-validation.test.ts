import { describe, expect, it } from 'vitest';
import {
  ALLOWED_MIME_BY_KIND,
  CAPSULE_HARD_MAX_BYTES,
  CAPSULE_SOFT_WARN_BYTES,
  LOCKOUT_COOLDOWN_MS,
  LOCKOUT_MAX_ATTEMPTS,
  MAX_ACTIVE_STAGING_PER_MEMBER,
  MAX_DROPS_PER_MEMBER_DEFAULT,
  MAX_DROPS_PER_MEMBER_LIMIT,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS_PER_DROP,
  MAX_PRIVATE_NOTES_PER_MEMBER,
  MAX_VIDEO_BYTES,
  MAX_VOICE_BYTES,
  MIN_UNLOCK_LEAD_MS,
  MULTIPART_PART_SIZE_BYTES,
  MULTIPART_THRESHOLD_BYTES,
  PIN_REGEX,
  PRESIGN_GET_TTL_SEC,
  PRESIGN_PUT_TTL_SEC,
  ROOM_CODE_ALPHABET,
  SEALING_GRACE_MS,
  SEALING_NO_ACTIVE_MS,
  computeMultipartPartCount,
  getMaxBytesForMediaCategory,
  isAllowedMimeType,
  isValidAnswerPhrase,
  isValidEntryPasscode,
  isValidIanaTimezone,
  isValidPin,
  isValidRoomCode,
  normalizeAnswerPhrase,
  normalizeEntryPasscode,
  normalizeRoomCode,
  resolveDisplayName,
  validateCapsuleTimestamps,
  verifyMagicBytes,
} from '../src/index.js';

describe('limits constants', () => {
  it('matches exact LLD size, quota, and timing ceilings', () => {
    expect(PIN_REGEX.test('1234')).toBe(true);
    expect(PIN_REGEX.test('123456')).toBe(true);
    expect(PIN_REGEX.test('123')).toBe(false);
    expect(PIN_REGEX.test('1234567')).toBe(false);
    expect(PIN_REGEX.test('12a4')).toBe(false);

    expect(ROOM_CODE_ALPHABET).toBe('23456789ABCDEFGHJKLMNPQRSTUVWXYZ');
    expect(MAX_VOICE_BYTES).toBe(40 * 1024 * 1024);
    expect(MAX_VIDEO_BYTES).toBe(250 * 1024 * 1024);
    expect(MAX_PHOTO_BYTES).toBe(20 * 1024 * 1024);
    expect(MAX_PHOTOS_PER_DROP).toBe(10);
    expect(MULTIPART_THRESHOLD_BYTES).toBe(20 * 1024 * 1024);
    expect(MULTIPART_PART_SIZE_BYTES).toBe(5 * 1024 * 1024);
    expect(MAX_DROPS_PER_MEMBER_DEFAULT).toBe(15);
    expect(MAX_DROPS_PER_MEMBER_LIMIT).toBe(30);
    expect(MAX_PRIVATE_NOTES_PER_MEMBER).toBe(20);
    expect(MAX_ACTIVE_STAGING_PER_MEMBER).toBe(3);
    expect(CAPSULE_SOFT_WARN_BYTES).toBe(1024 * 1024 * 1024);
    expect(CAPSULE_HARD_MAX_BYTES).toBe(2 * 1024 * 1024 * 1024);
    expect(SEALING_GRACE_MS).toBe(90_000);
    expect(SEALING_NO_ACTIVE_MS).toBe(5_000);
    expect(MIN_UNLOCK_LEAD_MS).toBe(55_000);
    expect(PRESIGN_PUT_TTL_SEC).toBe(900);
    expect(PRESIGN_GET_TTL_SEC).toBe(900);
    expect(LOCKOUT_MAX_ATTEMPTS).toBe(5);
    expect(LOCKOUT_COOLDOWN_MS).toBe(900_000);
  });
});

describe('credential and room code normalization & validation', () => {
  it('validates 4-6 digit PINs and trims surrounding whitespace', () => {
    expect(isValidPin('1234')).toBe(true);
    expect(isValidPin(' 0451 ')).toBe(true);
    expect(isValidPin('123456')).toBe(true);
    expect(isValidPin('123')).toBe(false);
    expect(isValidPin('1234567')).toBe(false);
    expect(isValidPin('abcd')).toBe(false);
  });

  it('normalizes answer phrases with NFKC, trim, lowercase, and whitespace collapse', () => {
    expect(normalizeAnswerPhrase("  My   Dog's\t Name \n")).toBe("my dog's name");
    // Full-width unicode NFKC normalization
    expect(normalizeAnswerPhrase('  Ｍｙ   Ｄｏｇ  ')).toBe('my dog');
    expect(isValidAnswerPhrase('  ab  ')).toBe(false);
    expect(isValidAnswerPhrase('  abc  ')).toBe(true);
    expect(isValidAnswerPhrase('a'.repeat(121))).toBe(false);
    expect(isValidAnswerPhrase('a'.repeat(120))).toBe(true);
  });

  it('normalizes and validates entry passcodes (4..64 chars)', () => {
    expect(normalizeEntryPasscode('  Winter\u00202027  ')).toBe('Winter 2027');
    expect(isValidEntryPasscode('abc')).toBe(false);
    expect(isValidEntryPasscode('abcd')).toBe(true);
    expect(isValidEntryPasscode('x'.repeat(64))).toBe(true);
    expect(isValidEntryPasscode('x'.repeat(65))).toBe(false);
  });

  it('normalizes and validates 6-char Crockford Base32 room codes', () => {
    expect(normalizeRoomCode(' ab 23 cd ')).toBe('AB23CD');
    expect(isValidRoomCode('AB23CD')).toBe(true);
    expect(isValidRoomCode('ab23cd')).toBe(true);
    // Excluded chars: 0, 1, I, O
    expect(isValidRoomCode('AB01IO')).toBe(false);
    expect(isValidRoomCode('AB23C')).toBe(false);
    expect(isValidRoomCode('AB23CDE')).toBe(false);
  });
});

describe('timezone and timestamp bounds validation', () => {
  it('validates IANA timezones including Asia/Kolkata, Australia/Sydney, America/Los_Angeles', () => {
    expect(isValidIanaTimezone('Asia/Kolkata')).toBe(true);
    expect(isValidIanaTimezone('Australia/Sydney')).toBe(true);
    expect(isValidIanaTimezone('America/Los_Angeles')).toBe(true);
    expect(isValidIanaTimezone('UTC')).toBe(true);
    expect(isValidIanaTimezone('Not/A_Timezone')).toBe(false);
    expect(isValidIanaTimezone('')).toBe(false);
  });

  it('enforces MIN_UNLOCK_LEAD_MS (55_000) and now < sealAt < unlockAt', () => {
    const now = 1_700_000_000_000;
    expect(
      validateCapsuleTimestamps({
        now,
        unlockAt: now + 60_000,
        sealAt: null,
      }),
    ).toEqual({ valid: true });

    expect(
      validateCapsuleTimestamps({
        now,
        unlockAt: now + 54_999,
        sealAt: null,
      }),
    ).toEqual({
      valid: false,
      reason: 'unlockAt must be at least 55 seconds in the future',
    });

    expect(
      validateCapsuleTimestamps({
        now,
        unlockAt: now + 120_000,
        sealAt: now + 60_000,
      }),
    ).toEqual({ valid: true });

    expect(
      validateCapsuleTimestamps({
        now,
        unlockAt: now + 120_000,
        sealAt: now,
      }).valid,
    ).toBe(false);

    expect(
      validateCapsuleTimestamps({
        now,
        unlockAt: now + 120_000,
        sealAt: now + 120_000,
      }).valid,
    ).toBe(false);

    // DST / timezone-agnostic UTC epoch bounds across spring-forward / fall-back transitions
    const sydneyPreDst = Date.parse('2026-10-03T14:00:00Z');
    const sydneyPostDst = Date.parse('2026-10-04T14:00:00Z');
    expect(
      validateCapsuleTimestamps({
        now: sydneyPreDst,
        unlockAt: sydneyPostDst,
        sealAt: sydneyPreDst + 3600_000,
      }).valid,
    ).toBe(true);
  });
});

describe('MIME allowlist and magic-byte verification', () => {
  it('allows only expected MIME types per category and blocks dangerous types', () => {
    expect(ALLOWED_MIME_BY_KIND.PHOTO).toEqual(['image/jpeg', 'image/png', 'image/webp']);
    expect(isAllowedMimeType('PHOTO', 'image/jpeg')).toBe(true);
    expect(isAllowedMimeType('PHOTO', 'image/svg+xml')).toBe(false);
    expect(isAllowedMimeType('PHOTO', 'text/html')).toBe(false);
    expect(isAllowedMimeType('VOICE', 'application/javascript')).toBe(false);
    expect(isAllowedMimeType('VIDEO', 'application/octet-stream')).toBe(false);
    expect(isAllowedMimeType('PHOTO', 'video/mp4')).toBe(false);
  });

  it('verifies valid JPEG, PNG, WEBP, WEBM, MP4, MOV, OGG, WAV, and MP3 magic bytes', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const webp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
    const mp4 = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
    ]);
    const mov = new Uint8Array([
      0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20,
    ]);
    const ogg = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);
    const wav = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45,
    ]);
    const mp3Id3 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00]);
    const mp3Sync = new Uint8Array([0xff, 0xfb, 0x90, 0x00]);

    expect(verifyMagicBytes('image/jpeg', jpeg)).toBe(true);
    expect(verifyMagicBytes('image/png', png)).toBe(true);
    expect(verifyMagicBytes('image/webp', webp)).toBe(true);
    expect(verifyMagicBytes('video/webm', webm)).toBe(true);
    expect(verifyMagicBytes('audio/webm', webm)).toBe(true);
    expect(verifyMagicBytes('video/mp4', mp4)).toBe(true);
    expect(verifyMagicBytes('audio/mp4', mp4)).toBe(true);
    expect(verifyMagicBytes('video/quicktime', mov)).toBe(true);
    expect(verifyMagicBytes('audio/ogg', ogg)).toBe(true);
    expect(verifyMagicBytes('audio/wav', wav)).toBe(true);
    expect(verifyMagicBytes('audio/mpeg', mp3Id3)).toBe(true);
    expect(verifyMagicBytes('audio/mpeg', mp3Sync)).toBe(true);
  });

  it('rejects spoofed SVG/HTML and non-media ISO BMFF brands', () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const html = new TextEncoder().encode('<!DOCTYPE html><html><script>alert(1)</script></html>');
    const heicFakeMp4 = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63, // ftyp heic
    ]);
    const avifFakeMp4 = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66, // ftyp avif
    ]);
    const webpHeaderAsWav = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);

    expect(verifyMagicBytes('image/jpeg', svg)).toBe(false);
    expect(verifyMagicBytes('image/png', html)).toBe(false);
    expect(verifyMagicBytes('image/svg+xml', svg)).toBe(false);
    expect(verifyMagicBytes('video/mp4', heicFakeMp4)).toBe(false);
    expect(verifyMagicBytes('video/mp4', avifFakeMp4)).toBe(false);
    expect(verifyMagicBytes('audio/wav', webpHeaderAsWav)).toBe(false);
    expect(verifyMagicBytes('image/jpeg', new Uint8Array([]))).toBe(false);
  });

  it('handles case/whitespace MIME normalization, truncated buffers, and multipart part calculations', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    expect(isAllowedMimeType('PHOTO', ' IMAGE/JPEG ')).toBe(true);
    expect(verifyMagicBytes(' IMAGE/JPEG ', jpeg)).toBe(true);

    expect(verifyMagicBytes('image/jpeg', new Uint8Array([0xff, 0xd8]))).toBe(false);
    expect(verifyMagicBytes('image/png', new Uint8Array([0x89, 0x50, 0x4e]))).toBe(false);
    expect(verifyMagicBytes('audio/mpeg', new Uint8Array([0xff]))).toBe(false);

    expect(getMaxBytesForMediaCategory('VOICE')).toBe(MAX_VOICE_BYTES);
    expect(getMaxBytesForMediaCategory('VIDEO')).toBe(MAX_VIDEO_BYTES);
    expect(getMaxBytesForMediaCategory('PHOTO')).toBe(MAX_PHOTO_BYTES);

    expect(computeMultipartPartCount(0)).toBe(0);
    expect(computeMultipartPartCount(20 * 1024 * 1024 + 1)).toBe(5);
    expect(computeMultipartPartCount(250 * 1024 * 1024)).toBe(50);
  });
});

describe('resolveDisplayName', () => {
  const members = [
    { memberId: 'mem-1', displayName: 'Aarav' },
    { memberId: 'mem-2', displayName: 'Priya' },
  ];

  it('prefers caller viewer-private alias over member displayName and falls back to Guest', () => {
    const aliases = { 'mem-1': 'Big Bro Aarav' };
    expect(resolveDisplayName('mem-1', aliases, members)).toBe('Big Bro Aarav');
    expect(resolveDisplayName('mem-2', aliases, members)).toBe('Priya');
    expect(resolveDisplayName('mem-unknown', aliases, members)).toBe('Guest');
  });
});
