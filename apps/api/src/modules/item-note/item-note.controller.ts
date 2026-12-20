import {
  type CreateItemRequest,
  CreateItemRequestSchema,
  type CreatePrivateNoteRequest,
  CreatePrivateNoteRequestSchema,
  type PatchItemRequest,
  PatchItemRequestSchema,
  type PatchPrivateNoteRequest,
  PatchPrivateNoteRequestSchema,
} from '@festive/shared';
import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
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
import { ItemNoteService } from './item-note.service.js';

@Controller('api/capsules/:id')
@UseGuards(CsrfOriginGuard, CapsuleSessionGuard)
export class ItemNoteController {
  constructor(
    @Inject(ItemNoteService) private readonly itemNotes: ItemNoteService,
  ) {}

  @Post('items')
  @HttpCode(HttpStatus.CREATED)
  createItem(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreateItemRequestSchema)) body: CreateItemRequest,
    @Req() req: AuthedRequest,
  ) {
    return this.itemNotes.createItem(id, req.capsuleSession!.memberId, body);
  }

  @Patch('items/:itemId')
  patchItem(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body(new ZodValidationPipe(PatchItemRequestSchema)) body: PatchItemRequest,
    @Req() req: AuthedRequest,
  ) {
    return this.itemNotes.patchItem(
      id,
      itemId,
      req.capsuleSession!.memberId,
      body,
    );
  }

  @Delete('items/:itemId')
  deleteItem(
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Req() req: AuthedRequest,
  ) {
    return this.itemNotes.deleteItem(
      id,
      itemId,
      req.capsuleSession!.memberId,
      req.capsuleSession!.role,
    );
  }

  @Post('private-notes')
  @HttpCode(HttpStatus.CREATED)
  createPrivateNote(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(CreatePrivateNoteRequestSchema))
    body: CreatePrivateNoteRequest,
    @Req() req: AuthedRequest,
  ) {
    return this.itemNotes.createPrivateNote(
      id,
      req.capsuleSession!.memberId,
      body,
    );
  }

  @Patch('private-notes/:noteId')
  patchPrivateNote(
    @Param('id') id: string,
    @Param('noteId') noteId: string,
    @Body(new ZodValidationPipe(PatchPrivateNoteRequestSchema))
    body: PatchPrivateNoteRequest,
    @Req() req: AuthedRequest,
  ) {
    return this.itemNotes.patchPrivateNote(
      id,
      noteId,
      req.capsuleSession!.memberId,
      body,
    );
  }

  @Delete('private-notes/:noteId')
  deletePrivateNote(
    @Param('id') id: string,
    @Param('noteId') noteId: string,
    @Req() req: AuthedRequest,
  ) {
    return this.itemNotes.deletePrivateNote(
      id,
      noteId,
      req.capsuleSession!.memberId,
    );
  }
}
