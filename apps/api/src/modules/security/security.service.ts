import { GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  type ErrorCode,
  LOCKOUT_COOLDOWN_MS,
  LOCKOUT_MAX_ATTEMPTS,
  type MemberRole,
} from '@festive/shared';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppError } from '../../common/errors.js';
import { AwsService } from '../aws/aws.service.js';
import type { CapsuleMetaRecord, MemberRecord } from '../aws/types.js';
import {
  extractClientIp,
  hashIp,
  type ScopedCookiePayload,
  signScopedCookieValue,
  verifyScopedCookieValue,
} from './crypto.helpers.js';

const COOKIE_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SSE_STREAMS_PER_IP = 10;

@Injectable()
export class SecurityService {
  private readonly activeSseStreams = new Map<string, number>();

  constructor(@Inject(AwsService) private readonly aws: AwsService) {}

  sessionCookieName(capsuleId: string): string {
    return `cap_sess_${capsuleId}`;
  }

  passcodeCookieName(capsuleId: string): string {
    return `cap_pass_${capsuleId}`;
  }

  private cookieSecurityOptions() {
    return {
      httpOnly: true,
      sameSite: 'lax' as const,
      secure: process.env.NODE_ENV === 'production',
      maxAge: COOKIE_MAX_AGE_MS,
    };
  }

  async setSessionCookie(
    res: Response,
    capsuleId: string,
    memberId: string,
    role: MemberRole,
  ): Promise<void> {
    const { sessionSigningSecret } = await this.aws.getSecrets();
    const val = signScopedCookieValue(
      {
        capsuleId,
        memberId,
        role,
        kind: 'SESS',
        exp: Date.now() + COOKIE_MAX_AGE_MS,
      },
      sessionSigningSecret,
    );
    res.cookie(this.sessionCookieName(capsuleId), val, {
      ...this.cookieSecurityOptions(),
      path: `/api/capsules/${capsuleId}`,
    });
  }

  clearSessionCookie(res: Response, capsuleId: string): void {
    const { maxAge: _maxAge, ...base } = this.cookieSecurityOptions();
    res.clearCookie(this.sessionCookieName(capsuleId), {
      ...base,
      path: `/api/capsules/${capsuleId}`,
    });
  }

  async setPasscodeCookie(res: Response, capsuleId: string): Promise<void> {
    const { sessionSigningSecret } = await this.aws.getSecrets();
    const val = signScopedCookieValue(
      {
        capsuleId,
        kind: 'PASS',
        exp: Date.now() + COOKIE_MAX_AGE_MS,
      },
      sessionSigningSecret,
    );
    res.cookie(this.passcodeCookieName(capsuleId), val, {
      ...this.cookieSecurityOptions(),
      path: '/api/capsules',
    });
  }

  async readSessionCookie(
    req: Request,
    capsuleId: string,
  ): Promise<ScopedCookiePayload | null> {
    const { sessionSigningSecret } = await this.aws.getSecrets();
    const raw = req.cookies?.[this.sessionCookieName(capsuleId)] as string | undefined;
    const verified = verifyScopedCookieValue(
      raw,
      capsuleId,
      'SESS',
      sessionSigningSecret,
    );
    if (!verified?.memberId || !verified.role) {
      return null;
    }
    return verified;
  }

  async readPasscodeCookie(req: Request, capsuleId: string): Promise<boolean> {
    const { sessionSigningSecret } = await this.aws.getSecrets();
    const raw = req.cookies?.[this.passcodeCookieName(capsuleId)] as string | undefined;
    return (
      verifyScopedCookieValue(raw, capsuleId, 'PASS', sessionSigningSecret) !== null
    );
  }

  async buildSaveLink(slug: string, token: string): Promise<string> {
    const { appOrigin } = await this.aws.getSecrets();
    return `${appOrigin}/c/${slug}?key=${token}`;
  }

  async getIpHash(req: Request): Promise<string> {
    const { ipPepper } = await this.aws.getSecrets();
    return hashIp(extractClientIp(req), ipPepper);
  }

  async checkRateLimit(
    scope: string,
    req: Request,
    limit: number,
    windowSec: number,
  ): Promise<void> {
    const ipHash = await this.getIpHash(req);
    const nowSec = Math.floor(Date.now() / 1000);
    const bucket = Math.floor(nowSec / windowSec);
    const windowEndSec = (bucket + 1) * windowSec;
    const res = await this.aws.ddb.send(
      new UpdateCommand({
        TableName: this.aws.tableName,
        Key: {
          PK: `RL#${scope}#${ipHash}`,
          SK: `WIN#${bucket}`,
        },
        UpdateExpression: 'ADD attempts :one SET #ttl = :ttl',
        ExpressionAttributeNames: { '#ttl': 'ttl' },
        ExpressionAttributeValues: {
          ':one': 1,
          ':ttl': windowEndSec + 3600,
        },
        ReturnValues: 'ALL_NEW',
      }),
    );
    const attempts = Number(res.Attributes?.attempts ?? 1);
    if (attempts > limit) {
      throw new AppError(
        'RATE_LIMITED',
        HttpStatus.TOO_MANY_REQUESTS,
        'Too many requests. Please wait before retrying.',
        { retryAfterSec: Math.max(1, windowEndSec - nowSec) },
      );
    }
  }

  assertNotLocked(lockedUntil: number | undefined, code: ErrorCode): void {
    const now = Date.now();
    if (lockedUntil && lockedUntil > now) {
      const retryAfterSec = Math.max(1, Math.ceil((lockedUntil - now) / 1000));
      throw new AppError(
        code,
        HttpStatus.TOO_MANY_REQUESTS,
        'Too many failed attempts. Please wait before trying again.',
        { retryAfterSec },
      );
    }
  }

  async recordMemberPinFailure(capsuleId: string, memberId: string): Promise<number> {
    return this.recordMemberFailure(
      capsuleId,
      memberId,
      'failedPinAttempts',
      'pinLockedUntil',
    );
  }

  async recordMemberAnswerFailure(capsuleId: string, memberId: string): Promise<number> {
    return this.recordMemberFailure(
      capsuleId,
      memberId,
      'failedAnswerAttempts',
      'answerLockedUntil',
    );
  }

  private async recordMemberFailure(
    capsuleId: string,
    memberId: string,
    attemptsAttr: 'failedPinAttempts' | 'failedAnswerAttempts',
    lockedAttr: 'pinLockedUntil' | 'answerLockedUntil',
  ): Promise<number> {
    const now = Date.now();
    const key = { PK: `CAP#${capsuleId}`, SK: `MEM#${memberId}` };
    let attempts = 0;

    // Step 1: atomically reset expired cooldown if applicable
    try {
      const resetRes = await this.aws.ddb.send(
        new UpdateCommand({
          TableName: this.aws.tableName,
          Key: key,
          UpdateExpression: `SET ${attemptsAttr} = :one, ${lockedAttr} = :zero`,
          ConditionExpression: `${lockedAttr} > :zero AND ${lockedAttr} <= :now`,
          ExpressionAttributeValues: {
            ':one': 1,
            ':zero': 0,
            ':now': now,
          },
          ReturnValues: 'ALL_NEW',
        }),
      );
      attempts = Number(resetRes.Attributes?.[attemptsAttr] ?? 1);
    } catch (err) {
      if ((err as { name?: string }).name !== 'ConditionalCheckFailedException') {
        throw err;
      }
      // Step 2: atomically increment attempts only if not currently locked
      try {
        const incRes = await this.aws.ddb.send(
          new UpdateCommand({
            TableName: this.aws.tableName,
            Key: key,
            UpdateExpression: `SET ${attemptsAttr} = if_not_exists(${attemptsAttr}, :zero) + :one`,
            ConditionExpression: `attribute_not_exists(${lockedAttr}) OR ${lockedAttr} <= :now`,
            ExpressionAttributeValues: {
              ':zero': 0,
              ':one': 1,
              ':now': now,
            },
            ReturnValues: 'ALL_NEW',
          }),
        );
        attempts = Number(incRes.Attributes?.[attemptsAttr] ?? 1);
      } catch (incErr) {
        if ((incErr as { name?: string }).name === 'ConditionalCheckFailedException') {
          return 0;
        }
        throw incErr;
      }
    }

    if (attempts >= LOCKOUT_MAX_ATTEMPTS) {
      try {
        await this.aws.ddb.send(
          new UpdateCommand({
            TableName: this.aws.tableName,
            Key: key,
            UpdateExpression: `SET ${lockedAttr} = :until`,
            ConditionExpression: `${attemptsAttr} >= :max AND (attribute_not_exists(${lockedAttr}) OR ${lockedAttr} <= :now)`,
            ExpressionAttributeValues: {
              ':until': now + LOCKOUT_COOLDOWN_MS,
              ':max': LOCKOUT_MAX_ATTEMPTS,
              ':now': now,
            },
          }),
        );
      } catch (lockErr) {
        if ((lockErr as { name?: string }).name !== 'ConditionalCheckFailedException') {
          throw lockErr;
        }
      }
    }
    return Math.max(0, LOCKOUT_MAX_ATTEMPTS - attempts);
  }

  async clearMemberPinLockout(capsuleId: string, memberId: string): Promise<void> {
    await this.aws.ddb.send(
      new UpdateCommand({
        TableName: this.aws.tableName,
        Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${memberId}` },
        UpdateExpression: 'SET failedPinAttempts = :zero, pinLockedUntil = :zero',
        ExpressionAttributeValues: { ':zero': 0 },
      }),
    );
  }

  async clearMemberAnswerAndPinLockout(
    capsuleId: string,
    memberId: string,
  ): Promise<void> {
    await this.aws.ddb.send(
      new UpdateCommand({
        TableName: this.aws.tableName,
        Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${memberId}` },
        UpdateExpression:
          'SET failedAnswerAttempts = :zero, answerLockedUntil = :zero, failedPinAttempts = :zero, pinLockedUntil = :zero',
        ExpressionAttributeValues: { ':zero': 0 },
      }),
    );
  }

  async checkPasscodeLock(capsuleId: string, req: Request): Promise<void> {
    const ipHash = await this.getIpHash(req);
    const res = await this.aws.ddb.send(
      new GetCommand({
        TableName: this.aws.tableName,
        Key: { PK: `RL#PASS#${capsuleId}#${ipHash}`, SK: 'LOCK' },
      }),
    );
    const lockedUntil = Number(res.Item?.lockedUntil ?? 0);
    this.assertNotLocked(lockedUntil, 'PASSCODE_LOCKED');
  }

  async recordPasscodeFailure(capsuleId: string, req: Request): Promise<number> {
    const ipHash = await this.getIpHash(req);
    const now = Date.now();
    const ttl = Math.floor((now + LOCKOUT_COOLDOWN_MS) / 1000) + 3600;
    const key = { PK: `RL#PASS#${capsuleId}#${ipHash}`, SK: 'LOCK' };
    let attempts = 0;

    try {
      const resetRes = await this.aws.ddb.send(
        new UpdateCommand({
          TableName: this.aws.tableName,
          Key: key,
          UpdateExpression: 'SET attempts = :one, lockedUntil = :zero, #ttl = :ttl',
          ConditionExpression: 'lockedUntil > :zero AND lockedUntil <= :now',
          ExpressionAttributeNames: { '#ttl': 'ttl' },
          ExpressionAttributeValues: { ':one': 1, ':zero': 0, ':ttl': ttl, ':now': now },
          ReturnValues: 'ALL_NEW',
        }),
      );
      attempts = Number(resetRes.Attributes?.attempts ?? 1);
    } catch (err) {
      if ((err as { name?: string }).name !== 'ConditionalCheckFailedException') {
        throw err;
      }
      try {
        const incRes = await this.aws.ddb.send(
          new UpdateCommand({
            TableName: this.aws.tableName,
            Key: key,
            UpdateExpression: 'SET attempts = if_not_exists(attempts, :zero) + :one, #ttl = :ttl',
            ConditionExpression: 'attribute_not_exists(lockedUntil) OR lockedUntil <= :now',
            ExpressionAttributeNames: { '#ttl': 'ttl' },
            ExpressionAttributeValues: { ':zero': 0, ':one': 1, ':ttl': ttl, ':now': now },
            ReturnValues: 'ALL_NEW',
          }),
        );
        attempts = Number(incRes.Attributes?.attempts ?? 1);
      } catch (incErr) {
        if ((incErr as { name?: string }).name === 'ConditionalCheckFailedException') {
          return 0;
        }
        throw incErr;
      }
    }

    if (attempts >= LOCKOUT_MAX_ATTEMPTS) {
      try {
        await this.aws.ddb.send(
          new UpdateCommand({
            TableName: this.aws.tableName,
            Key: key,
            UpdateExpression: 'SET lockedUntil = :until, #ttl = :ttl',
            ConditionExpression: 'attempts >= :max AND (attribute_not_exists(lockedUntil) OR lockedUntil <= :now)',
            ExpressionAttributeNames: { '#ttl': 'ttl' },
            ExpressionAttributeValues: {
              ':until': now + LOCKOUT_COOLDOWN_MS,
              ':max': LOCKOUT_MAX_ATTEMPTS,
              ':ttl': ttl,
              ':now': now,
            },
          }),
        );
      } catch (lockErr) {
        if ((lockErr as { name?: string }).name !== 'ConditionalCheckFailedException') {
          throw lockErr;
        }
      }
    }
    return Math.max(0, LOCKOUT_MAX_ATTEMPTS - attempts);
  }

  async clearPasscodeLock(capsuleId: string, req: Request): Promise<void> {
    const ipHash = await this.getIpHash(req);
    const ttl = Math.floor(Date.now() / 1000) + 3600;
    await this.aws.ddb.send(
      new UpdateCommand({
        TableName: this.aws.tableName,
        Key: { PK: `RL#PASS#${capsuleId}#${ipHash}`, SK: 'LOCK' },
        UpdateExpression: 'SET attempts = :zero, lockedUntil = :zero, #ttl = :ttl',
        ExpressionAttributeNames: { '#ttl': 'ttl' },
        ExpressionAttributeValues: { ':zero': 0, ':ttl': ttl },
      }),
    );
  }

  async assertAllowedOrigin(req: Request): Promise<void> {
    const { appOrigin } = await this.aws.getSecrets();
    const allowedOrigins = new Set<string>([appOrigin]);
    if (process.env.NODE_ENV !== 'production') {
      allowedOrigins.add('http://localhost:5173');
      allowedOrigins.add('http://127.0.0.1:5173');
      allowedOrigins.add('http://localhost:3000');
    }

    const originHeader = req.headers.origin;
    const refererHeader = req.headers.referer;
    let sourceOrigin: string | undefined = originHeader;
    if (!sourceOrigin && refererHeader) {
      try {
        sourceOrigin = new URL(refererHeader).origin;
      } catch {
        sourceOrigin = undefined;
      }
    }

    if (!sourceOrigin || !allowedOrigins.has(sourceOrigin)) {
      throw new AppError(
        'FORBIDDEN',
        HttpStatus.FORBIDDEN,
        'Origin not allowed',
      );
    }
  }

  async acquireSseStream(req: Request): Promise<() => void> {
    const ipHash = await this.getIpHash(req);
    const current = this.activeSseStreams.get(ipHash) ?? 0;
    if (current >= MAX_SSE_STREAMS_PER_IP) {
      throw new AppError(
        'RATE_LIMITED',
        HttpStatus.TOO_MANY_REQUESTS,
        'Too many concurrent live event streams',
      );
    }
    await this.checkRateLimit('SSE', req, 60, 60);
    this.activeSseStreams.set(ipHash, current + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const count = this.activeSseStreams.get(ipHash) ?? 0;
      if (count <= 1) {
        this.activeSseStreams.delete(ipHash);
      } else {
        this.activeSseStreams.set(ipHash, count - 1);
      }
    };
  }

  assertNotSample(meta: CapsuleMetaRecord): void {
    if (meta.isSample === true) {
      throw new AppError(
        'SAMPLE_READ_ONLY',
        HttpStatus.FORBIDDEN,
        'Sample capsule is read-only',
      );
    }
  }

  async getCapsuleMetaOrThrow(capsuleId: string): Promise<CapsuleMetaRecord> {
    const res = await this.aws.ddb.send(
      new GetCommand({
        TableName: this.aws.tableName,
        Key: { PK: `CAP#${capsuleId}`, SK: 'META' },
      }),
    );
    if (!res.Item) {
      throw new AppError(
        'CAPSULE_NOT_FOUND',
        HttpStatus.NOT_FOUND,
        'Capsule not found',
      );
    }
    return res.Item as CapsuleMetaRecord;
  }

  async getMemberOrThrow(
    capsuleId: string,
    memberId: string,
  ): Promise<MemberRecord> {
    const res = await this.aws.ddb.send(
      new GetCommand({
        TableName: this.aws.tableName,
        Key: { PK: `CAP#${capsuleId}`, SK: `MEM#${memberId}` },
      }),
    );
    if (!res.Item) {
      throw new AppError('UNAUTHORIZED', HttpStatus.UNAUTHORIZED, 'Member not found');
    }
    return res.Item as MemberRecord;
  }
}
