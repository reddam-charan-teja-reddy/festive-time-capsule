import { Module } from '@nestjs/common';
import { AuthMemberController } from './auth-member.controller.js';
import { AuthMemberService } from './auth-member.service.js';

@Module({
  controllers: [AuthMemberController],
  providers: [AuthMemberService],
  exports: [AuthMemberService],
})
export class AuthMemberModule {}
