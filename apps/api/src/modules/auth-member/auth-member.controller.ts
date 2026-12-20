import {
  type ClaimTokenRequest,
  ClaimTokenRequestSchema,
  type HostAuthRequest,
  HostAuthRequestSchema,
  type HostResetPinRequest,
  HostResetPinRequestSchema,
  type JoinCapsuleRequest,
  JoinCapsuleRequestSchema,
  type MemberResetPinRequest,
  MemberResetPinRequestSchema,
  type ReclaimMemberRequest,
  ReclaimMemberRequestSchema,
  type UpdateEmailRequest,
  UpdateEmailRequestSchema,
  type UpsertAliasRequest,
  UpsertAliasRequestSchema,
} from '@festive/shared';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import {
  type AuthedRequest,
  CapsuleSessionGuard,
  CsrfOriginGuard,
  PasscodeOrSessionGuard,
} from '../security/guards.js';
import { SecurityService } from '../security/security.service.js';
import { AuthMemberService } from './auth-member.service.js';

@Controller('api')
export class AuthMemberController {
  constructor(
    @Inject(AuthMemberService) private readonly authMember: AuthMemberService,
    @Inject(SecurityService) private readonly security: SecurityService,
  ) {}

  @Post('auth/claim-token')
  @UseGuards(CsrfOriginGuard)
  @HttpCode(HttpStatus.OK)
  claimToken(
    @Body(new ZodValidationPipe(ClaimTokenRequestSchema)) body: ClaimTokenRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authMember.claimToken(body.token, req, res);
  }

  @Post('capsules/:id/host/auth')
  @UseGuards(CsrfOriginGuard)
  @HttpCode(HttpStatus.OK)
  hostAuth(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(HostAuthRequestSchema)) body: HostAuthRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authMember.hostAuth(id, body.pin, req, res);
  }

  @Get('capsules/:id/host/recovery-question')
  @UseGuards(PasscodeOrSessionGuard)
  hostRecoveryQuestion(@Param('id') id: string, @Req() req: Request) {
    return this.authMember.getHostRecoveryQuestion(id, req);
  }

  @Post('capsules/:id/host/reset-pin')
  @UseGuards(CsrfOriginGuard)
  @HttpCode(HttpStatus.OK)
  hostResetPin(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(HostResetPinRequestSchema))
    body: HostResetPinRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authMember.hostResetPin(id, body, req, res);
  }

  @Post('capsules/:id/join')
  @UseGuards(CsrfOriginGuard, PasscodeOrSessionGuard)
  @HttpCode(HttpStatus.CREATED)
  join(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(JoinCapsuleRequestSchema))
    body: JoinCapsuleRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authMember.joinCapsule(id, body, req, res);
  }

  @Post('capsules/:id/reclaim')
  @UseGuards(CsrfOriginGuard, PasscodeOrSessionGuard)
  @HttpCode(HttpStatus.OK)
  reclaim(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ReclaimMemberRequestSchema))
    body: ReclaimMemberRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authMember.reclaimMember(id, body.memberId, body.pin, req, res);
  }

  @Get('capsules/:id/members/:memberId/recovery-question')
  @UseGuards(PasscodeOrSessionGuard)
  memberRecoveryQuestion(
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Req() req: Request,
  ) {
    return this.authMember.getRecoveryQuestion(id, memberId, req);
  }

  @Post('capsules/:id/reset-pin')
  @UseGuards(CsrfOriginGuard, PasscodeOrSessionGuard)
  @HttpCode(HttpStatus.OK)
  memberResetPin(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(MemberResetPinRequestSchema))
    body: MemberResetPinRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.authMember.memberResetPin(id, body, req, res);
  }

  @Post('capsules/:id/rotate-token')
  @UseGuards(CsrfOriginGuard, CapsuleSessionGuard)
  @HttpCode(HttpStatus.OK)
  rotateToken(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.authMember.rotateToken(id, req.capsuleSession!.memberId);
  }

  @Post('capsules/:id/logout')
  @UseGuards(CsrfOriginGuard)
  @HttpCode(HttpStatus.OK)
  logout(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.security.clearSessionCookie(res, id);
    return { ok: true };
  }

  @Get('capsules/:id/me')
  @UseGuards(CapsuleSessionGuard)
  getMe(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.authMember.getMe(id, req.capsuleSession!.memberId);
  }

  @Patch('capsules/:id/me/email')
  @UseGuards(CsrfOriginGuard, CapsuleSessionGuard)
  updateEmail(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(UpdateEmailRequestSchema))
    body: UpdateEmailRequest,
    @Req() req: AuthedRequest,
  ) {
    return this.authMember.updateEmail(id, req.capsuleSession!.memberId, body.email);
  }

  @Post('capsules/:id/presence')
  @UseGuards(CsrfOriginGuard, CapsuleSessionGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  presence(@Param('id') id: string, @Req() req: AuthedRequest) {
    return this.authMember.heartbeatPresence(id, req.capsuleSession!.memberId);
  }

  @Put('capsules/:id/aliases/:targetMemberId')
  @UseGuards(CsrfOriginGuard, CapsuleSessionGuard)
  upsertAlias(
    @Param('id') id: string,
    @Param('targetMemberId') targetMemberId: string,
    @Body(new ZodValidationPipe(UpsertAliasRequestSchema))
    body: UpsertAliasRequest,
    @Req() req: AuthedRequest,
  ) {
    return this.authMember.upsertAlias(
      id,
      req.capsuleSession!.memberId,
      targetMemberId,
      body.aliasName,
    );
  }

  @Delete('capsules/:id/aliases/:targetMemberId')
  @UseGuards(CsrfOriginGuard, CapsuleSessionGuard)
  deleteAlias(
    @Param('id') id: string,
    @Param('targetMemberId') targetMemberId: string,
    @Req() req: AuthedRequest,
  ) {
    return this.authMember.deleteAlias(
      id,
      req.capsuleSession!.memberId,
      targetMemberId,
    );
  }
}
