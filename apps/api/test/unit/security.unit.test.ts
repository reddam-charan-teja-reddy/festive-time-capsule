import { afterEach, describe, expect, it } from 'vitest';
import { isValidRoomCode } from '@festive/shared';
import type { Request } from 'express';
import { AwsService } from '../../src/modules/aws/aws.service.js';
import {
  extractClientIp,
  formatSchedulerAt,
  generateRoomCode,
  generateSaveToken,
  hashSaveToken,
  redactSecretsFromText,
  scryptHashSecret,
  scryptVerifySecret,
  signScopedCookieValue,
  verifyScopedCookieValue,
} from '../../src/modules/security/crypto.helpers.js';

describe('Security & Crypto primitives', () => {
  it('hashes and verifies secrets with scrypt (N=16384, r=8, p=1) and timingSafeEqual', async () => {
    const hash = await scryptHashSecret('0451');
    expect(hash).toMatch(/^scrypt\$16384\$8\$1\$[0-9a-f]{32}\$[0-9a-f]{128}$/);
    await expect(scryptVerifySecret('0451', hash)).resolves.toBe(true);
    await expect(scryptVerifySecret('0452', hash)).resolves.toBe(false);
    await expect(scryptVerifySecret('0451', 'invalid$hash')).resolves.toBe(false);
  });

  it('generates 256-bit base64url save tokens and SHA-256 hex lookup hashes', () => {
    const token = generateSaveToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const digest = hashSaveToken(token);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSaveToken(token)).toBe(digest);
  });

  it('generates valid 6-char Crockford Base32 room codes', () => {
    for (let i = 0; i < 200; i += 1) {
      const code = generateRoomCode();
      expect(code).toHaveLength(6);
      expect(isValidRoomCode(code)).toBe(true);
    }
  });

  it('signs and verifies capsule-scoped HMAC cookies and rejects tampering or cross-capsule reuse', () => {
    const secret = 'test-signing-secret-at-least-32-chars-long';
    const token = signScopedCookieValue(
      { capsuleId: 'cap-1', memberId: 'mem-1', role: 'HOST', kind: 'SESS', exp: Date.now() + 60_000 },
      secret,
    );
    const verified = verifyScopedCookieValue(token, 'cap-1', 'SESS', secret);
    expect(verified).toMatchObject({ capsuleId: 'cap-1', memberId: 'mem-1', role: 'HOST', kind: 'SESS' });

    // Cross-capsule reuse must fail
    expect(verifyScopedCookieValue(token, 'cap-2', 'SESS', secret)).toBeNull();
    // Wrong kind (PASS vs SESS) must fail
    expect(verifyScopedCookieValue(token, 'cap-1', 'PASS', secret)).toBeNull();
    // Tampering must fail
    expect(verifyScopedCookieValue(`${token}x`, 'cap-1', 'SESS', secret)).toBeNull();
    // Expired token must fail
    const expired = signScopedCookieValue(
      { capsuleId: 'cap-1', memberId: 'mem-1', role: 'MEMBER', kind: 'SESS', exp: Date.now() - 1000 },
      secret,
    );
    expect(verifyScopedCookieValue(expired, 'cap-1', 'SESS', secret)).toBeNull();
  });

  it('formats EventBridge Scheduler at() expressions in UTC rounding up to the next second without Z or ms', () => {
    const exact = Date.UTC(2027, 0, 1, 5, 30, 45, 0);
    expect(formatSchedulerAt(exact)).toBe('at(2027-01-01T05:30:45)');
    const subSecond = Date.UTC(2027, 0, 1, 5, 30, 45, 1);
    expect(formatSchedulerAt(subSecond)).toBe('at(2027-01-01T05:30:46)');
  });

  it('redacts PINs, tokens, answer phrases, passcodes, and cookies from logs', () => {
    const raw =
      'POST /api/auth/claim-token?key=SecretToken123 body={"pin":"1234","newPin":"5678","answerPhrase":"my dog","entryPasscode":"winter27","token":"tok123"} Cookie: cap_sess_1=abc';
    const redacted = redactSecretsFromText(raw);
    expect(redacted).not.toContain('SecretToken123');
    expect(redacted).not.toContain('1234');
    expect(redacted).not.toContain('5678');
    expect(redacted).not.toContain('my dog');
    expect(redacted).not.toContain('winter27');
    expect(redacted).not.toContain('tok123');
    expect(redacted).not.toContain('cap_sess_1=abc');
  });

  it('extracts client IP strictly from CloudFront-Viewer-Address or socket.remoteAddress and ignores spoofed X-Forwarded-For', () => {
    const cfReq = {
      headers: { 'cloudfront-viewer-address': '203.0.113.9:54321' },
      socket: { remoteAddress: '10.0.0.1' },
    } as unknown as Request;
    expect(extractClientIp(cfReq)).toBe('203.0.113.9');

    const cfV6Req = {
      headers: { 'cloudfront-viewer-address': '[2001:db8::1]:443' },
      socket: { remoteAddress: '10.0.0.1' },
    } as unknown as Request;
    expect(extractClientIp(cfV6Req)).toBe('2001:db8::1');

    // Spoofed X-Forwarded-For without CloudFront-Viewer-Address or TRUST_XFF_RIGHTMOST must be ignored
    const xffReq = {
      headers: { 'x-forwarded-for': '198.51.100.77, 203.0.113.42' },
      socket: { remoteAddress: '10.0.0.1' },
    } as unknown as Request;
    expect(extractClientIp(xffReq)).toBe('10.0.0.1');

    // Behind managed Lambda Web Function proxy (TRUST_XFF_RIGHTMOST=true), rightmost IP is trusted
    const origTrustXff = process.env.TRUST_XFF_RIGHTMOST;
    try {
      process.env.TRUST_XFF_RIGHTMOST = 'true';
      expect(extractClientIp(xffReq)).toBe('203.0.113.42');
    } finally {
      if (origTrustXff === undefined) {
        delete process.env.TRUST_XFF_RIGHTMOST;
      } else {
        process.env.TRUST_XFF_RIGHTMOST = origTrustXff;
      }
    }
  });

  describe('AwsService production secret guard', () => {
    const origEnv = { ...process.env };
    afterEach(() => {
      process.env = { ...origEnv };
    });

    it('rejects placeholder or local-dev secrets when NODE_ENV=production', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.SESSION_SIGNING_SECRET_PARAM;
      delete process.env.IP_PEPPER_PARAM;
      delete process.env.APP_ORIGIN_PARAM;
      process.env.SESSION_SIGNING_SECRET = 'REPLACE-VIA-SSM-AFTER-FIRST-DEPLOY-32-BYTES';
      process.env.IP_PEPPER = 'REPLACE-VIA-SSM-AFTER-FIRST-DEPLOY-PEPPER';
      process.env.APP_ORIGIN = 'https://d123.cloudfront.net';

      const aws = new AwsService();
      await expect(aws.getSecrets()).rejects.toThrow(/placeholder/i);
      aws.onModuleDestroy();
    });
  });
});
