import {
  CreateCapsuleRequestSchema,
  type CreateCapsuleRequest,
  ExtendSealRequestSchema,
  type ExtendSealRequest,
  SealCapsuleRequestSchema,
  type SealCapsuleRequest,
  VerifyPasscodeRequestSchema,
  type VerifyPasscodeRequest,
} from '@festive/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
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
  HostRoleGuard,
  PasscodeOrSessionGuard,
} from '../security/guards.js';
import { CapsuleService } from './capsule.service.js';

@Controller('api')
export class CapsuleController {
  constructor(@Inject(CapsuleService) private readonly capsules: CapsuleService) {}

  @Get('health')
  health() {
    return this.capsules.health();
  }

  @Post('capsules')
  @UseGuards(CsrfOriginGuard)
  @HttpCode(HttpStatus.CREATED)
  create(
    @Body(new ZodValidationPipe(CreateCapsuleRequestSchema))
    body: CreateCapsuleRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.capsules.createCapsule(body, req, res);
  }

  @Get('capsules/resolve/:codeOrSlug')
  resolve(@Param('codeOrSlug') codeOrSlug: string, @Req() req: Request) {
    return this.capsules.resolveCapsule(codeOrSlug, req);
  }

  @Post('capsules/:id/verify-passcode')
  @UseGuards(CsrfOriginGuard)
  @HttpCode(HttpStatus.OK)
  verifyPasscode(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(VerifyPasscodeRequestSchema))
    body: VerifyPasscodeRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.capsules.verifyPasscode(id, body.entryPasscode, req, res);
  }

  @Get('capsules/:id')
  @UseGuards(PasscodeOrSessionGuard)
  getPublicView(@Req() req: AuthedRequest) {
    return this.capsules.getPublicView(req.capsuleMeta!);
  }

  @Patch('capsules/:id/host/extend-seal')
  @UseGuards(CsrfOriginGuard, CapsuleSessionGuard, HostRoleGuard)
  extendSeal(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(ExtendSealRequestSchema)) body: ExtendSealRequest,
  ) {
    return this.capsules.extendSeal(id, body.sealAt);
  }

  @Post('capsules/:id/host/seal')
  @UseGuards(CsrfOriginGuard, CapsuleSessionGuard, HostRoleGuard)
  @HttpCode(HttpStatus.OK)
  seal(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(SealCapsuleRequestSchema)) body: SealCapsuleRequest,
  ) {
    return this.capsules.sealCapsule(id, body.confirmGrace);
  }
}
