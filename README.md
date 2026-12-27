# Winter Jubilee — Next-Year Festive Time Capsule

A zero-login, server-side time-locked group memory capsule built for the **WeMakeDevs × AWS Winter Hacks** hackathon. Friends and families open a shared room link, drop voice notes, video wishes, photo stacks, public predictions, and private 1-on-1/sub-group notes—then seal the capsule until next year (or test the full unlock lifecycle in **60 seconds** using **Demo Test Mode**).

- **Live Deployed App (`ap-southeast-2`):** https://t4w6bvkhwzbqskqf.phs.lambda-web.ap-southeast-2.on.aws
- **Instant Sample Capsule (Read-Only):** https://t4w6bvkhwzbqskqf.phs.lambda-web.ap-southeast-2.on.aws/c/sample-winter-hearth-2026 (Room Code: `SMPL26`, Demo PIN: `1234`)
- **Demo Video (< 3 min):** https://youtu.be/ZhUk_UKBpAQ?si=_bLSJWER1eOXBIpM
- **Detailed LLDs:** [`docs/lld/00_INDEX_AND_PHASES.md`](docs/lld/00_INDEX_AND_PHASES.md)

---

## What It Does

1. **Zero-Account Festive Rooms:** No sign-up wall or global OAuth. Hosts start a capsule in seconds, pick a festive theme (`Christmas Hearth`, `New Year Midnight`, `Lohri Bonfire`, `Pongal Harvest`, or `Custom`), and share a `/c/<slug>` invite link, 6-character Crockford Base32 room code, and scannable QR card—with optional room Entry Passcode protection.
2. **True Server-Side Time-Lock (`OPEN -> SEALING -> SEALED -> UNLOCKED`):**
   - While sealed (`now < unlockAt`), unsealed contents and media stay invisible on the server—wrapped keepsakes show only sender, item count, and optional shared-device attribution (*"With / For: Dadi"*).
   - Host time extensions (`+15m`, `+1h`, `+24h`), 90-second active-upload grace windows, and empty-capsule seal protection keep everyone's uploads safe.
3. **Rich Multi-Format Keepsakes (Direct-to-S3):**
   - **Voice & Video (`<= 10 min`):** In-browser `MediaRecorder` capture with auto-cap guards (`40 MB` audio / `250 MB` video) and resumable 5 MB S3 Multipart uploads.
   - **Multi-Photo Drops (`1..10` photos):** Client-side HEIC conversion (`heic2any`), EXIF orientation preservation, and resize compression (`<= 2048px`).
   - **Predictions & Live Voting:** Reveal Day *Story Mode*, *Memory Board*, *Prediction Arena* (*"Spot On!"* / *"Not Even Close!"*), and *Group Oracle Leaderboard*.
   - **Private Notes Vault:** Messages for 1 member or a custom sub-group, strictly isolated at Reveal Day so unaddressed members—and even the Host—receive `0` unauthorized notes.
4. **Cross-Device Recovery 1 Year Later:** Three recovery paths per capsule: `?key=<token>` Personal Save Link (stripped cleanly from the URL bar via `history.replaceState` before claiming), Member Name + PIN (`scrypt`), or Recovery Answer Phrase reset, plus downloadable RFC 5545 `.ics` calendar reminders and optional email alerts via Amazon SES.

---

## Architecture & AWS Stack (`ap-southeast-2`, Free Plan)

![Winter Jubilee — Festive Time Capsule Architecture](docs/assets/architecture-diagram.png)

- **AWS Lambda Web Functions (`AWS::Lambda::WebFunction`, `nodejs24.x`):** Hosts the NestJS + Express API, SSE (`/api/capsules/:id/events`), Helmet security headers (`HSTS`, `DENY`, `nosniff`, strict CSP), and the bundled React + Vite SPA (`public/`) over HTTPS in `ApplicationManaged` mode (an optional `ENABLE_CLOUDFRONT=true` path with OAC + CloudFront Function is also included in CDK).
- **AWS Lambda (`WorkerFn`, `nodejs24.x`, `arm64`) + Amazon EventBridge Scheduler:** One-shot `at(...)` schedules trigger server-side `SEAL`, `SEALING_FINALIZE`, and `UNLOCK` transitions, backed by an Amazon SQS Dead-Letter Queue (`WorkerDlq`) and Amazon CloudWatch Logs.
- **Amazon DynamoDB (`FestiveCapsulesTable`):** Single-table design (`PK`/`SK`, `PAY_PER_REQUEST`, DynamoDB `TTL`) using `TransactWriteItems` and conditional expressions for atomic room codes, 2 GB capsule storage ceilings, 5-attempt lockout windows, and race-free state transitions.
- **Amazon S3 + AWS KMS (`CapsuleKey`):** `MediaBucket` has `BlockPublicAccess.BLOCK_ALL`, `enforceSSL`, KMS CMK encryption with Bucket Key, CORS exposing `ETag`, and 24-hour `staging/` lifecycle expiration; objects are promoted to `media/` only after server-side magic-byte checks, and served at reveal via 15-minute presigned `GET` URLs.
- **Amazon SES, SSM Parameter Store & AWS Budgets:** KMS-encrypted optional email recovery tokens decrypted only at unlock for verified SES dispatch; `SecureString` parameters (`/festive-capsule/session-secret`, `/festive-capsule/ip-pepper`) kept out of CloudFormation templates; `$15.0 USD/month` AWS Budget alert (`FestiveCapsule-Monthly-Cost`).

### AWS Open-Source & Local Tools Used

- **AWS CDK (`aws-cdk-lib`, `aws-cdk`)**: Single-stack TypeScript infrastructure (`infra/lib/capsule-stack.ts`).
- **AWS SDK for JavaScript v3 (`@aws-sdk/*`)**: Modular DynamoDB, S3, S3 Presigner, KMS, Scheduler, SES, and SSM clients.
- **Amazon DynamoDB Local & LocalStack (`docker-compose.local.yml`)**: Local DynamoDB and S3 emulation for development and integration tests.
- **AWS Agent Toolkit / AWS MCP Server Skills**: Guided service setup, Free Plan checks, and IAM/security validation.

---

## Monorepo Layout

```text
packages/shared   # Zod schemas, limits, enums, Crockford Base32 & normalization helpers
apps/api          # NestJS HTTP API + SSE + static SPA host (packaged into api-bundle.zip)
apps/worker       # esbuild ESM EventBridge Worker Lambda (seal, finalize, unlock, SES emails)
apps/web          # React + Vite + Tailwind CSS SPA (MediaRecorder, heic2any, jsQR, .ics)
infra             # AWS CDK stack targeting ap-southeast-2
scripts           # package-api.mjs, bootstrap-local.ts, seed-sample.ts
docs/lld          # Full modular low-level design & verification docs
```

---

## Quick Start (Local Development)

**Prerequisites:** Node.js `>= 24`, npm `>= 10`, and Docker Desktop (for DynamoDB Local + LocalStack S3).

```bash
# 1. Install workspace dependencies
npm install

# 2. Copy local environment template
cp .env.example .env

# 3. Start DynamoDB Local (:8000) & LocalStack S3 (:4566)
docker compose -f docker-compose.local.yml up -d

# 4. Create local table, S3 bucket & CORS, and seed sample capsule
npm run bootstrap:local
npm run seed:local

# 5. Start API (:3000) and Vite Web dev server (:5173) in separate terminals
npm --workspace=@festive/api run dev
npm --workspace=@festive/web run dev
```

### Build & Verification Commands

```bash
npm run typecheck
npm run build:all
npm test -- --project shared --project web --project infra
npx vitest run --project api test/unit/security.unit.test.ts
npx vitest run --project local-infra test/package-api.test.ts
npm run cdk:synth -- --quiet

# Requires Docker running (DynamoDB Local + LocalStack S3):
npm test
npm run test:e2e
```

---

## Deploying to AWS (`ap-southeast-2`)

See [`docs/lld/05_AWS_INFRA_AND_DEPLOY.md`](docs/lld/05_AWS_INFRA_AND_DEPLOY.md) for the full runbook:

1. Provision out-of-band SSM `SecureString` secrets `/festive-capsule/session-secret` and `/festive-capsule/ip-pepper` and verify your sender email in Amazon SES (`ap-southeast-2`).
2. Build and package all artifacts (`npm run build:all` bundles `apps/web/dist` into `api-bundle.zip`).
3. Bootstrap & deploy CDK:
   ```bash
   cd infra
   npx cdk bootstrap aws://<ACCOUNT_ID>/ap-southeast-2 --profile <aws-profile>
   ENFORCE_PROD_SECRETS=true SES_FROM_EMAIL=<verified-email> npx cdk deploy FestiveCapsuleStack --profile <aws-profile>
   # Optional: schedule automatic stack teardown before Free Plan expiration
   ENFORCE_PROD_SECRETS=true SES_FROM_EMAIL=<verified-email> npx cdk deploy FestiveCapsuleCleanupStack --profile <aws-profile>
   ```
4. Seed the live sample capsule:
   ```bash
   npx tsx scripts/seed-sample.ts --env prod --table FestiveCapsulesTable --bucket <MediaBucketName> --region ap-southeast-2
   ```

---

## AI Usage Disclosure

Per hackathon transparency guidelines, AI assistance was used during development alongside human product direction, architecture decisions, credential management, and live AWS testing:

- **Agentic Harness:** **Google Antigravity** (agentic IDE & terminal harness with AWS Agent Toolkit rules and AWS MCP documentation skills).
- **AI Model:** **Gemini** reasoning/coding assistant inside Google Antigravity.
- **Scope of AI Assistance:** Used to help draft the LLD documents, scaffold TypeScript/NestJS/React/CDK modules, run codebase/security audits, write unit/integration/E2E tests, adapt infrastructure for Free Plan deployment constraints, and run deployment/verification commands under human review. All deployed AWS infrastructure, security controls, and live workflows were tested against the running system before submission.
