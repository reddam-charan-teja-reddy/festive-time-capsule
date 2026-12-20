import { Global, Module } from '@nestjs/common';
import {
  CapsuleSessionGuard,
  CsrfOriginGuard,
  HostRoleGuard,
  PasscodeOrSessionGuard,
} from './guards.js';
import { SecurityService } from './security.service.js';

@Global()
@Module({
  providers: [
    SecurityService,
    CsrfOriginGuard,
    CapsuleSessionGuard,
    HostRoleGuard,
    PasscodeOrSessionGuard,
  ],
  exports: [
    SecurityService,
    CsrfOriginGuard,
    CapsuleSessionGuard,
    HostRoleGuard,
    PasscodeOrSessionGuard,
  ],
})
export class SecurityModule {}
