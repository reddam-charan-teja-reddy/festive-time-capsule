import { Module } from '@nestjs/common';
import { CapsuleController } from './capsule.controller.js';
import { CapsuleService } from './capsule.service.js';

@Module({
  controllers: [CapsuleController],
  providers: [CapsuleService],
  exports: [CapsuleService],
})
export class CapsuleModule {}
