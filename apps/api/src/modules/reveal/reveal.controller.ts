import { type VoteRequest, VoteRequestSchema } from '@festive/shared';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ZodValidationPipe } from '../../common/zod-validation.pipe.js';
import {
  type AuthedRequest,
  CapsuleSessionGuard,
  CsrfOriginGuard,
  PasscodeOrSessionGuard,
} from '../security/guards.js';
import { RevealService } from './reveal.service.js';

@Controller('api/capsules/:id')
export class RevealController {
  constructor(@Inject(RevealService) private readonly reveal: RevealService) {}

  @Get('reveal')
  @UseGuards(PasscodeOrSessionGuard)
  getReveal(@Req() req: AuthedRequest) {
    return this.reveal.getReveal(
      req.capsuleMeta!,
      req.capsuleSession?.memberId,
    );
  }

  @Post('items/:itemId/vote')
  @UseGuards(CsrfOriginGuard, CapsuleSessionGuard)
  @HttpCode(HttpStatus.OK)
  vote(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body(new ZodValidationPipe(VoteRequestSchema)) body: VoteRequest,
    @Req() req: AuthedRequest,
  ) {
    return this.reveal.votePrediction(
      id,
      itemId,
      req.capsuleSession!.memberId,
      body.verdict,
    );
  }
}
