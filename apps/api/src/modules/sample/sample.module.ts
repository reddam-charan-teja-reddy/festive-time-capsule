import type { SampleCapsuleResponse } from '@festive/shared';
import { Controller, Get, HttpStatus, Inject, Module } from '@nestjs/common';
import { AppError } from '../../common/errors.js';
import { AwsService } from '../aws/aws.service.js';
import { RevealModule } from '../reveal/reveal.module.js';
import { RevealService } from '../reveal/reveal.service.js';
import { StateMachineService } from '../state-machine/state-machine.service.js';

const SAMPLE_CAPSULE_ID = 'sample-festive-2026';

@Controller('api/demo')
export class SampleController {
  constructor(
    @Inject(AwsService) private readonly aws: AwsService,
    @Inject(StateMachineService) private readonly stateMachine: StateMachineService,
    @Inject(RevealService) private readonly reveal: RevealService,
  ) {}

  @Get('sample-capsule')
  async getSampleCapsule(): Promise<SampleCapsuleResponse> {
    const meta = await this.stateMachine.getMeta(SAMPLE_CAPSULE_ID);
    if (!meta) {
      throw new AppError(
        'CAPSULE_NOT_FOUND',
        HttpStatus.NOT_FOUND,
        'Sample capsule has not been seeded yet',
      );
    }
    const base = await this.reveal.getReveal(meta, 'mem-sample-recipient');
    return {
      ...base,
      demoCredentials: {
        sampleRecipientName: 'Aarav',
        samplePin: '1234',
      },
    };
  }
}

@Module({
  imports: [RevealModule],
  controllers: [SampleController],
})
export class SampleModule {}
