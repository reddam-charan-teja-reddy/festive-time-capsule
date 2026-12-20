import { Module } from '@nestjs/common';
import { CapsuleModule } from '../capsule/capsule.module.js';
import { EventsController } from './events.controller.js';

@Module({
  imports: [CapsuleModule],
  controllers: [EventsController],
})
export class EventsModule {}
