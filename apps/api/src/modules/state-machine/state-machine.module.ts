import { Global, Module } from '@nestjs/common';
import { StateMachineService } from './state-machine.service.js';

@Global()
@Module({
  providers: [StateMachineService],
  exports: [StateMachineService],
})
export class StateMachineModule {}
