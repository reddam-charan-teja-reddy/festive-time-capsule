import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { MemberRole } from '@festive/shared';
import type { Request } from 'express';
import { AppError } from '../../common/errors.js';
import type { CapsuleMetaRecord } from '../aws/types.js';
import { SecurityService } from './security.service.js';

export interface CapsuleSessionContext {
  capsuleId: string;
  memberId: string;
  role: MemberRole;
}

export interface AuthedRequest extends Request {
  capsuleSession?: CapsuleSessionContext;
  capsuleMeta?: CapsuleMetaRecord;
}

function getParamString(val: string | string[] | undefined): string | undefined {
  if (typeof val === 'string') return val;
  if (Array.isArray(val)) return val[0];
  return undefined;
}

@Injectable()
export class CsrfOriginGuard implements CanActivate {
  constructor(@Inject(SecurityService) private readonly security: SecurityService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    if (req.headers['x-capsule-client'] !== '1') {
      throw new AppError(
        'FORBIDDEN',
        HttpStatus.FORBIDDEN,
        'Missing X-Capsule-Client header',
      );
    }
    await this.security.assertAllowedOrigin(req);
    return true;
  }
}

@Injectable()
export class CapsuleSessionGuard implements CanActivate {
  constructor(@Inject(SecurityService) private readonly security: SecurityService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const capsuleId = getParamString(req.params.id);
    if (!capsuleId) {
      throw new AppError('CAPSULE_NOT_FOUND', HttpStatus.NOT_FOUND, 'Capsule ID missing');
    }
    const sess = await this.security.readSessionCookie(req, capsuleId);
    if (!sess?.memberId || !sess.role) {
      throw new AppError(
        'UNAUTHORIZED',
        HttpStatus.UNAUTHORIZED,
        'Valid capsule session required',
      );
    }
    req.capsuleSession = {
      capsuleId,
      memberId: sess.memberId,
      role: sess.role,
    };
    return true;
  }
}

@Injectable()
export class HostRoleGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    if (!req.capsuleSession || req.capsuleSession.role !== 'HOST') {
      throw new AppError(
        'FORBIDDEN',
        HttpStatus.FORBIDDEN,
        'Host role required for this operation',
      );
    }
    return true;
  }
}

@Injectable()
export class PasscodeOrSessionGuard implements CanActivate {
  constructor(@Inject(SecurityService) private readonly security: SecurityService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const capsuleId = getParamString(req.params.id);
    if (!capsuleId) {
      throw new AppError('CAPSULE_NOT_FOUND', HttpStatus.NOT_FOUND, 'Capsule ID missing');
    }
    const meta = await this.security.getCapsuleMetaOrThrow(capsuleId);
    req.capsuleMeta = meta;

    const sess = await this.security.readSessionCookie(req, capsuleId);
    if (sess?.memberId && sess.role) {
      req.capsuleSession = {
        capsuleId,
        memberId: sess.memberId,
        role: sess.role,
      };
      return true;
    }

    if (!meta.settings.entryPasscodeHash) {
      return true;
    }

    const hasPass = await this.security.readPasscodeCookie(req, capsuleId);
    if (!hasPass) {
      throw new AppError(
        'PASSCODE_REQUIRED',
        HttpStatus.FORBIDDEN,
        'Entry passcode clearance required',
      );
    }
    return true;
  }
}
