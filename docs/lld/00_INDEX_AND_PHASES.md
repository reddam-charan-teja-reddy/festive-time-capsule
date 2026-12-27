# Festive Time Capsule — LLD Index, Monorepo Architecture & Execution Phases

**Baseline Inputs:** [DESIGN_SPEC.md](file:///c:/Users/c9014/Downloads/winteraws/DESIGN_SPEC.md) · [LLD_DISCOVERY_DUMP.md](file:///c:/Users/c9014/Downloads/winteraws/LLD_DISCOVERY_DUMP.md) · [AGENTS.md](file:///c:/Users/c9014/Downloads/winteraws/AGENTS.md)  
**Target Region & Plan:** `ap-southeast-2` (Sydney) · New AWS Experience `FREE` Plan (`385723259321`)

---

## 1. Document Map (Zero-Overlap Modular LLD)

| Doc | Scope |
| :--- | :--- |
| [00_INDEX_AND_PHASES.md](file:///c:/Users/c9014/Downloads/winteraws/docs/lld/00_INDEX_AND_PHASES.md) | Monorepo structure, dependency boundaries, parallel/linear build, deploy & verification gates |
| [01_SHARED_CONTRACTS.md](file:///c9014/Downloads/winteraws/docs/lld/01_SHARED_CONTRACTS.md) | Canonical TS types, Zod schemas, limits, MIME allowlists, error codes, REST & SSE contracts |
| [02_DATA_AND_STATE_MACHINE.md](file:///c:/Users/c9014/Downloads/winteraws/docs/lld/02_DATA_AND_STATE_MACHINE.md) | DynamoDB single-table design, `TransactWriteItems`, state machine DAG, races, `EVT#` log |
| [03_SECURITY_AND_CRYPTO.md](file:///c:/Users/c9014/Downloads/winteraws/docs/lld/03_SECURITY_AND_CRYPTO.md) | `scrypt`, tokens, KMS email tokens, `HttpOnly` cookies, CSRF, lockouts, S3/magic-bytes, ACLs |
| [04_BACKEND_AND_WORKER.md](file:///c9014/Downloads/winteraws/docs/lld/04_BACKEND_AND_WORKER.md) | NestJS modules, `nodejs24.x`/`arm64` packaging, Worker Lambda (`SEAL`/`UNLOCK`), SES isolation |
| [05_AWS_INFRA_AND_DEPLOY.md](file:///c9014/Downloads/winteraws/docs/lld/05_AWS_INFRA_AND_DEPLOY.md) | Single-stack `ap-southeast-2` CDK, Lambda Web Function (`ApplicationManaged` Free Plan default or optional CloudFront OAC), S3/KMS, Scheduler |
| [06_FRONTEND_MEDIA_AND_UX.md](file:///c:/Users/c9014/Downloads/winteraws/docs/lld/06_FRONTEND_MEDIA_AND_UX.md) | React routes/stores, themed keepsakes, `MediaRecorder`/HEIC/EXIF, 5 MB multipart, `.ics`, SSE |
| [07_TESTING_AND_VERIFICATION_PLAN.md](file:///c9014/Downloads/winteraws/docs/lld/07_TESTING_AND_VERIFICATION_PLAN.md) | Contract-first TDD protocol, local Docker stack, security/race test cases, cloud smoke & demo |

---

## 2. Monorepo Structure

```text
winteraws/
├── package.json                  # npm workspaces: packages/*, apps/*, infra
├── tsconfig.base.json            # Strict TypeScript baseline
├── docker-compose.local.yml      # DynamoDB Local (:8000) + LocalStack S3 (:4566)
├── packages/
│   └── shared/                   # Zero-runtime-bloat pure TS + Zod contracts
│       └── src/
│           ├── enums.ts          # Status, Theme, ContributionType, ErrorCode, SseEventType
│           ├── limits.ts         # MIME allowlists, byte/duration/drop ceilings, Crockford Base32
│           ├── schemas/          # Request & redacted Response Zod DTOs (authoritative API contract)
│           └── validation.ts     # Pure normalizeAnswerPhrase, isValidPin, timestamp bounds
├── apps/
│   ├── api/                      # NestJS HTTP server (Lambda Web Function nodejs24.x + local dev)
│   │   ├── src/
│   │   │   ├── main.ts           # Binds AWS_LAMBDA_HTTP_ENDPOINT ?? 0.0.0.0:3000
│   │   │   ├── lambda-shim/      # Generated index.js ESM entrypoint at ZIP root
│   │   │   └── modules/          # aws, security, state-machine, capsule, auth-member, upload, item-note, reveal, events, sample
│   │   └── test/                 # unit/, contract/, integration/, security/
│   ├── worker/                   # EventBridge Scheduler target Lambda (esbuild single-file ESM bundle)
│   │   ├── src/                  # handler.ts, seal.ts, unlock.ts, ses.ts
│   │   └── test/
│   └── web/                      # React + Vite + Tailwind SPA
│       ├── src/
│       │   ├── api/              # Typed fetch client + SSE client + Multipart XHR uploader
│       │   ├── media/            # MediaRecorder probe, 720p constraints, HEIC/EXIF compressor, .ics, jsQR
│       │   ├── state/            # Capsule store + resolveDisplayName(memberId)
│       │   ├── components/       # Keepsake cards, themes, modals, audio/video players
│       │   └── pages/            # Home, Create, CapsuleRoom (Open/Sealed/Reveal), Sample
│       └── e2e/                  # Playwright multi-context & mobile tests
├── infra/                        # AWS CDK (TypeScript) — single stack in ap-southeast-2
│   ├── bin/app.ts
│   ├── lib/
│   │   ├── capsule-stack.ts
│   │   └── cf-spa-rewrite.js     # CloudFront Function (optional ENABLE_CLOUDFRONT=true mode)
│   └── test/                     # CDK assertions & SCP compliance tests
└── scripts/
    ├── bootstrap-local.ts        # Creates DynamoDB Local table + LocalStack S3 bucket & CORS
    ├── seed-sample.ts            # Idempotently seeds isSample=true capsule + real audio/photo media directly under media/
    └── package-api.mjs           # Builds tsc -> dist + web SPA public/ + prod node_modules + index.js ZIP (<512 MB)
```

---

## 3. Parallel & Linear Phased Execution Plan

Every phase enforces **Contract-First TDD**: tests derived from [01_SHARED_CONTRACTS.md](file:///c:/Users/c9014/Downloads/winteraws/docs/lld/01_SHARED_CONTRACTS.md) and [02_DATA_AND_STATE_MACHINE.md](file:///c:/Users/c9014/Downloads/winteraws/docs/lld/02_DATA_AND_STATE_MACHINE.md) are written and verified failing **before** writing production code in that phase.

```mermaid
flowchart LR
    P0["Phase 0: Workspace, Shared Contracts & Local Test Harness"]
    P1A["Phase 1A: NestJS API & Security/Data Modules (Local DDB + S3)"]
    P1B["Phase 1B: Worker Lambda & CDK Infra (ap-southeast-2)"]
    P1C["Phase 1C: React UI, Media Pipeline & Mocked/Contract Client"]
    P2["Phase 2: Full-Stack Local Integration + Playwright E2E + Security Audit"]
    P3["Phase 3: Live AWS Deploy (ap-southeast-2) + Sample Seed + Cloud Smoke"]
    P4["Phase 4: Cross-Device/Safari Verification + Demo Video & Submission"]

    P0 --> P1A
    P0 --> P1B
    P0 --> P1C
    P1A --> P2
    P1B --> P2
    P1C --> P2
    P2 --> P3
    P3 --> P4
```

### Phase Gates (Definition of Done)

| Phase | Mode | Build / Write Scope | Mandatory Gate Before Exiting Phase |
| :--- | :--- | :--- | :--- |
| **Phase 0: Foundation & Contracts** | Linear (blocks Phase 1) | Workspace `package.json`, `packages/shared` (all enums, limits, Zod schemas, pure validators), `docker-compose.local.yml`, `bootstrap-local.ts`, test runners (`vitest`, `playwright`). | `packages/shared` unit tests 100% pass (validation, limits, normalization, token/code rules); `DynamoDB Local` + `LocalStack S3` healthy locally. |
| **Phase 1A: Backend API & Core Security** | Parallelizable | Contract/security/integration tests first -> `AwsModule`, `SecurityModule`, `CapsuleModule`, `AuthModule`, `MemberModule`, `UploadModule`, `ItemModule`, `PrivateNoteModule`, `RevealModule`, `EventsModule` (SSE), `SampleModule`. | All backend unit, DTO redaction contract, DynamoDB transaction/race, S3 magic-byte/`staging->media` promotion, and lockout security tests pass against local DDB + S3. |
| **Phase 1B: Worker & AWS CDK Infra** | Parallelizable | Worker tests + CDK assertion tests first -> `apps/worker` (`SEAL`/`SEALING_FINALIZE`/`UNLOCK` + SES sandbox isolation) + `infra/` (`CapsuleStack` in `ap-southeast-2`) + `scripts/package-api.mjs`. | Worker integration tests pass locally; `cdk synth` clean (`ap-southeast-2` only, no `us-east-1` stack, KMS `Decrypt` + `GenerateDataKey*`, S3 CORS `ETag`, `WebFunction` bare name); `package-api.mjs` produces valid `<512 MB` ZIP with root `index.js` + `@aws-sdk/*` + zero native x64 binaries. |
| **Phase 3: `ap-southeast-2` Deploy & Cloud Smoke** | Linear | `cdk bootstrap` (if needed) -> `cdk deploy` -> run `seed-sample.ts` (uploads to `media/sample-festive-2026/...`) -> verify live `AppUrl` (`WebFunctionEndpoint` by default on Free Plan, or CloudFront when `ENABLE_CLOUDFRONT=true`), curl security checks, 60s EventBridge Scheduler CloudWatch canary, SES verified email test. | Live `/api/health` 200; direct S3 returns `403` (and direct Lambda URL returns `403` when CloudFront OAC is enabled); live 60s EventBridge Worker fires & unlocks; `ETag` CORS multipart upload verified on real S3. |
| **Phase 4: Polish & Hackathon Submission** | Linear | Mobile/WhatsApp banner & audio/video smoke check, cold-user usability test, record `< 3:00` demo video, verify README + Builder Center SheerID. | All submission deliverables verified against [winter_hacks_info.md](file:///c:/Users/c9014/Downloads/winteraws/winter_hacks_info.md). |

---

## 4. Current Deployment & Submission Status (2026-12-20)

- **GitHub Repository (Public):** https://github.com/reddam-charan-teja-reddy/festive-time-capsule (`main`)
- **Live AWS URL (`ap-southeast-2`, Free Plan):** https://t4w6bvkhwzbqskqf.phs.lambda-web.ap-southeast-2.on.aws (`FestiveCapsuleStack`, `WebFunctionEndpoint` in `ApplicationManaged` mode; CloudFront blocked at `403` pending account verification)
- **Live Sample Capsule:** https://t4w6bvkhwzbqskqf.phs.lambda-web.ap-southeast-2.on.aws/c/sample-winter-hearth-2026 (`SMPL26`, Demo PIN `1234`)
- **YouTube Demo Video:** https://youtu.be/ZhUk_UKBpAQ?si=_bLSJWER1eOXBIpM
- **Budgets, Messaging & Auto-Teardown:** `FestiveCapsule-Monthly-Cost` (`$15.0 USD/month`, `HEALTHY`, `us-east-1` Budgets API); SES verified sender identity (`ap-southeast-2`); SSM `SecureString` parameters provisioned out-of-band; `FestiveCapsuleCleanupStack` (`ap-southeast-2`) scheduled via EventBridge Scheduler (`pre-expiration-teardown` at `2027-06-01T09:00:00Z`) to delete `FestiveCapsuleStack` before `2027-06-10` Free Plan expiry.
- **Verification Scope:** `npm run typecheck`, `npm run build:all`, `shared`/`web`/`infra` (`45` tests), `api` `security.unit.test.ts` (`8` tests), `local-infra` `package-api.test.ts` (`1` test), `cdk synth`, and live AWS smoke + room-privacy/ACL + 60s EventBridge Worker + SES tests passed. Docker-dependent `api`/`worker` integration suites and Playwright `test:e2e` require Docker Desktop and were not re-run after final CloudFront-free changes.
