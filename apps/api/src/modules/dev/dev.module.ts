import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Module,
  Post,
} from '@nestjs/common';
import { AwsService } from '../aws/aws.service.js';
import {
  StateMachineService,
  type WorkerPayload,
} from '../state-machine/state-machine.service.js';

@Controller('api/dev')
export class DevController {
  constructor(
    @Inject(AwsService) private readonly aws: AwsService,
    @Inject(StateMachineService) private readonly stateMachine: StateMachineService,
  ) {}

  @Post('trigger-worker')
  @HttpCode(HttpStatus.OK)
  triggerWorker(@Body() body: WorkerPayload) {
    return this.stateMachine.runWorkerAction(body);
  }

  @Get('outbox')
  getOutbox() {
    return { messages: this.aws.devOutbox };
  }
}

@Module({
  controllers: [DevController],
})
export class DevModule {}
