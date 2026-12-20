import { Module } from '@nestjs/common';
import { ItemNoteController } from './item-note.controller.js';
import { ItemNoteService } from './item-note.service.js';

@Module({
  controllers: [ItemNoteController],
  providers: [ItemNoteService],
  exports: [ItemNoteService],
})
export class ItemNoteModule {}
