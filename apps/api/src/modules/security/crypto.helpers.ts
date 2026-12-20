import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  scrypt,
  timingSafeEqual,
} from 'node:crypto';
import type { MemberRole } from '@festive/shared';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '@festive/shared';
import type { Request } from 'express';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

function scryptAsync(
  secret: string,
  salt: Buffer,
  keylen: number,
  options: { N: number; r: number; p: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(secret, salt, keylen, options, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

export async function scryptHashSecret(plain: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scryptAsync(plain, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export async function scryptVerifySecret(
  plain: string,
  stored: string,
): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') {
    return false;
  }
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const saltHex = parts[4];
  const hashHex = parts[5];
  if (
    !Number.isInteger(N) ||
    !Number.isInteger(r) ||
    !Number.isInteger(p) ||
    !saltHex ||
    !hashHex
  ) {
    return false;
  }
  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    const actual = await scryptAsync(plain, salt, expected.length, { N, r, p });
    if (actual.length !== expected.length) {
      return false;
    }
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function generateSaveToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSaveToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function hashIp(ip: string, pepper: string): string {
  return createHash('sha256').update(`${pepper}:${ip}`, 'utf8').digest('hex');
}

export function generateRoomCode(): string {
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
    out += ROOM_CODE_ALPHABET[randomInt(0, ROOM_CODE_ALPHABET.length)];
  }
  return out;
}

export function generateSlug(title: string, roomCode: string): string {
  const base = title
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const prefix = base || 'capsule';
  return `${prefix}-${roomCode.toLowerCase()}`;
}

export interface ScopedCookiePayload {
  capsuleId: string;
  memberId?: string;
  role?: MemberRole;
  kind: 'SESS' | 'PASS';
  exp: number;
}

export function signScopedCookieValue(
  payload: ScopedCookiePayload,
  secret: string,
): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret)
    .update(encoded, 'utf8')
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyScopedCookieValue(
  token: string | undefined,
  expectedCapsuleId: string,
  expectedKind: 'SESS' | 'PASS',
  secret: string,
): ScopedCookiePayload | null {
  if (!token) {
    return null;
  }
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) {
    return null;
  }
  const encoded = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!sig) {
    return null;
  }

  const expectedSig = createHmac('sha256', secret)
    .update(encoded, 'utf8')
    .digest('base64url');

  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8'),
    ) as ScopedCookiePayload;
    if (
      payload.capsuleId !== expectedCapsuleId ||
      payload.kind !== expectedKind ||
      typeof payload.exp !== 'number' ||
      payload.exp <= Date.now()
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function formatSchedulerAt(epochMs: number): string {
  const roundedUpMs = Math.ceil(epochMs / 1000) * 1000;
  const d = new Date(roundedUpMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `at(${yyyy}-${mm}-${dd}T${hh}:${min}:${ss})`;
}

export function redactSecretsFromText(input: string): string {
  return input
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(
      /("(?:token|pin|newPin|hostPin|answerPhrase|hostAnswerPhrase|entryPasscode|email|hostEmail)"\s*:\s*")([^"]*)(")/gi,
      '$1[REDACTED]$3',
    )
    .replace(/(cap_sess_[^=\s;]+=)[^;\s]+/gi, '$1[REDACTED]')
    .replace(/(cap_pass_[^=\s;]+=)[^;\s]+/gi, '$1[REDACTED]')
    .replace(/((?:Cookie|Set-Cookie):\s*)[^\r\n]+/gi, '$1[REDACTED]');
}

export function extractClientIp(req: Request): string {
  const cfViewer = req.headers['cloudfront-viewer-address'];
  const raw = Array.isArray(cfViewer) ? cfViewer[0] : cfViewer;
  if (raw && typeof raw === 'string') {
    // CloudFront-Viewer-Address format: IPv4:port or [IPv6]:port
    if (raw.startsWith('[')) {
      const end = raw.indexOf(']');
      if (end > 1) {
        return raw.slice(1, end);
      }
    }
    const lastColon = raw.lastIndexOf(':');
    if (lastColon > 0 && raw.indexOf(':') === lastColon) {
      return raw.slice(0, lastColon);
    }
    return raw;
  }

  if (process.env.TRUST_XFF_RIGHTMOST === 'true') {
    const xff = req.headers['x-forwarded-for'];
    const rawXff = Array.isArray(xff) ? xff[xff.length - 1] : xff;
    if (rawXff && typeof rawXff === 'string') {
      const parts = rawXff
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);
      const rightmost = parts[parts.length - 1];
      if (rightmost) {
        return rightmost;
      }
    }
  }

  return req.socket?.remoteAddress ?? '127.0.0.1';
}
