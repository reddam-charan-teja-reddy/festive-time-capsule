import {
  type CompleteUploadRequest,
  CompleteUploadRequestSchema,
  type PartUrlsRequest,
  PartUrlsRequestSchema,
  type PresignUploadRequest,
  PresignUploadRequestSchema,
} from '@festive/shared';
import {
  Body,
  Controller,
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
} from '../security/guards.js';
import { UploadService } from './upload.service.js';

@Controller('api/capsules/:id/uploads')
@UseGuards(CsrfOriginGuard, CapsuleSessionGuard)
export class UploadController {
  constructor(@Inject(UploadService) private readonly uploads: UploadService) {}

  @Post('presign')
  @HttpCode(HttpStatus.CREATED)
  presign(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(PresignUploadRequestSchema))
    body: PresignUploadRequest,
    @Req() req: AuthedRequest,
  ) {
    return this.uploads.presign(id, req.capsuleSession!.memberId, body, req);
  }

  @Post(':uploadId/part-urls')
  @HttpCode(HttpStatus.OK)
  partUrls(
    @Param('id') id: string,
    @Param('uploadId') uploadId: string,
    @Body(new ZodValidationPipe(PartUrlsRequestSchema)) body: PartUrlsRequest,
    @Req() req: AuthedRequest,
  ) {
    return this.uploads.getPartUrls(
      id,
      uploadId,
      req.capsuleSession!.memberId,
      body.partNumbers,
    );
  }

  @Post(':uploadId/complete')
  @HttpCode(HttpStatus.OK)
  complete(
    @Param('id') id: string,
    @Param('uploadId') uploadId: string,
    @Body(new ZodValidationPipe(CompleteUploadRequestSchema))
    body: CompleteUploadRequest,
    @Req() req: AuthedRequest,
  ) {
    return this.uploads.completeMultipart(
      id,
      uploadId,
      req.capsuleSession!.memberId,
      body,
    );
  }

  @Post(':uploadId/abort')
  @HttpCode(HttpStatus.OK)
  abort(
    @Param('id') id: string,
    @Param('uploadId') uploadId: string,
    @Req() req: AuthedRequest,
  ) {
    return this.uploads.abortUpload(id, uploadId, req.capsuleSession!.memberId);
  }
}
