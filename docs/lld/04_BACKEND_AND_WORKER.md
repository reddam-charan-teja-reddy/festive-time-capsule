# 04 — Backend (NestJS) & Worker Lambda Design

---

## 1. NestJS Application Architecture (`apps/api`)

### Bootstrap & Lambda Web Functions Entry (`main.ts` + `index.js`)
- **Port Binding:** Parse `process.env.AWS_LAMBDA_HTTP_ENDPOINT || '0.0.0.0:3000'` using `lastIndexOf(':')` (handling IPv6 brackets cleanly), and call `await app.listen(port, host)`. Never bind `localhost` or `127.0.0.1` in production, and never wrap with `serverless-express`.
- **Middleware, SPA Static Hosting & Pipes (`configureApp`):**
  - `helmet()` security headers + strict CSP (with `worker-src 'self' blob:` and `MediaBucket` HTTPS origin), HSTS, `DENY`, `nosniff`, and `no-referrer` when `NODE_ENV=production` or `SERVE_STATIC_SPA=true`, plus `cookie-parser` (reads `cap_sess_<id>` & `cap_pass_<id>`).
  - When `SERVE_STATIC_SPA=true` (Free Plan default without CloudFront), Express serves `public/assets` (`365d`, `immutable`), root static files (`index: false`), and `GET`/`HEAD` SPA fallback to `public/index.html` (`Cache-Control: no-cache`) for non-`/api/` and non-`/assets/` routes.
  - `compression()` configured with a filter skipping `text/event-stream` (`res.getHeader('Content-Type')?.includes('text/event-stream')` or `req.path.endsWith('/events')`).
  - Global `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`.
  - Global `RedactingLoggerInterceptor` & `ApiExceptionFilter` (maps domain errors + S3 `EntityTooSmall`/`InvalidPart`/`NoSuchKey`/`NotFound` → `400 VALIDATION_ERROR` and strips secrets/stack traces).
- **Build & Packaging (`scripts/package-api.mjs`):**
  1. Build `packages/shared` (`tsc`), then compile `apps/api` via `tsc -p tsconfig.build.json` (`emitDecoratorMetadata: true` preserved—do NOT rely on Node 24 raw `.ts` stripping!).
  2. Assemble staging directory with compiled `dist/`, built React SPA assets in `public/` (when `apps/web/dist/index.html` exists), `package.json` (`"type": "module"`), root **`index.js`** (`import './dist/main.js';`), and pruned Linux-compatible pure-JS production `node_modules` (`--os=linux --no-optional`, including all `@aws-sdk/*` packages, since Web Functions do not preinstall AWS SDK).
  3. Zip `< 512 MB` and validate entry `/index.js` exists at ZIP root and zero `.node` native binaries exist.

### Module Breakdown

| Module | Responsibilities | Dependencies |
| :--- | :--- | :--- |
| `AwsModule` | Singleton `DynamoDBDocumentClient`, `S3Client` (`requestChecksumCalculation: 'WHEN_REQUIRED'`), `KMSClient`, `SchedulerClient`, `SecretsCache` (loads `SESSION_SIGNING_SECRET`, `IP_PEPPER`, and `APP_ORIGIN` from SSM Parameter Store with lazy refresh/fallback, or local env in dev). | AWS SDK v3 |
| `SecurityModule` | `scrypt` hash/verify, `NFKC` normalization, CSPRNG token/roomCode/ULID generators, HMAC cookie sign/verify, `RateLimitGuard` (`RL#`), `CsrfOriginGuard`, `PasscodeGuard`, `CapsuleSessionGuard`, `HostRoleGuard`. | `AwsModule`, `node:crypto` |
| `StateMachineModule` | Shared atomic transitions: `lazySealCheck()`, `lazyUnsealCheck()`, `appendSseEvent()` (`EVT#`), `scheduleSealOrUnlock()`. | `AwsModule` |
| `CapsuleModule` | `POST /capsules`, `resolve/:codeOrSlug`, `verify-passcode`, `GET /capsules/:id` (with `CapsulePublicView` serializer), `extend-seal`, `seal`. | `SecurityModule`, `StateMachineModule` |
| `AuthMemberModule` | `claim-token`, `join`, `reclaim`, `recovery-question`, `reset-pin`, `rotate-token`, `logout`, `GET /me`, `PATCH /me/email`, `presence` (updates `lastSeenAt` unconditionally; emits `PRESENCE_UPDATED` only when previous `lastSeenAt < now - 45_000`), `PUT/DELETE /aliases/:targetId`, `host/auth`, `host/recovery-question`, `host/reset-pin`. | `SecurityModule`, `AwsModule` |
| `UploadModule` | `presign` (Single PUT vs Multipart Init + `STG#` quota check), `part-urls`, `complete` (`ListParts` `0 < totalPartBytes <= stg.declaredBytes` + `CompleteMultipartUpload` + `HeadObject`), `abort` (`STG#.status === 'ACTIVE'` only). | `AwsModule`, `SecurityModule` |
| `ItemNoteModule` | `POST/PATCH/DELETE /items` & `/private-notes` (magic-byte check + S3 `CopyObject` `MetadataDirective: 'REPLACE'` `staging/ -> media/` + `DeleteObject` + `TransactWriteItems` + post-commit cleanup + `SEALING` completion trigger). | `UploadModule`, `StateMachineModule` |
| `RevealModule` | `GET /reveal` (time-gated + Private Note ACL filter + per-caller 15m Presigned `GET`s + Oracle leaderboard), `POST /items/:itemId/vote` (atomic vote + counts). | `AwsModule`, `SecurityModule`, `StateMachineModule` |
| `EventsModule` | `GET /events` SSE stream (`1.5s` `stateVersion` poll + `EVT#` replay + `SYNC_SNAPSHOT` + `15s` `: keepalive\n\n` + `840s` graceful close with `retry: 1000`). | `AwsModule`, `StateMachineModule`, `SecurityModule` |
| `SampleModule` | `GET /api/demo/sample-capsule` (serves read-only pre-seeded festive reunion with real playable Presigned `GET`s). | `AwsModule` |

---

## 2. EventBridge Scheduler Integration (`StateMachineModule`)

- **Schedule Names:** `cap-${capsuleId}-seal`, `cap-${capsuleId}-finalize`, `cap-${capsuleId}-unlock` (within 64-char limit if `capsuleId` is 26-char ULID/compact ID!).
- **Expression Formatting Helper:**
  `formatSchedulerAt(epochMs)`: converts UTC date to `at(YYYY-MM-DDTHH:mm:ss)` (**no `Z`, no milliseconds**), `ScheduleExpressionTimezone: 'UTC'`, `FlexibleTimeWindow: { Mode: 'OFF' }`, `ActionAfterCompletion: 'DELETE'`.
- **Full-Payload `UpdateSchedule` Wrapper:**
  - Always passes complete `ScheduleExpression`, `ScheduleExpressionTimezone`, `FlexibleTimeWindow`, `Target`, and `ActionAfterCompletion`.
  - On `extend-seal`: update DynamoDB `sealAt` **first**, then call `UpdateSchedule`; if `ResourceNotFoundException` (race with `ActionAfterCompletion: DELETE`), call `CreateSchedule` if `newSealAt > Date.now()`.
- **Local Dev Mode (`ENABLE_LOCAL_SCHEDULER=true`):**
  - Instead of calling EventBridge, exposes `POST /api/dev/trigger-worker` (disabled/not registered when `NODE_ENV === 'production'`) and optional in-memory `setTimeout` calling the exact same `WorkerService` handler function used by `apps/worker`.

---

## 3. Worker Lambda (`apps/worker`)

Single lightweight esbuild ESM bundle (`arm64`, `nodejs24.x`, timeout `300s`, SQS DLQ `WorkerDlq`) invoked by EventBridge Scheduler with payload `{ action: 'SEAL' | 'SEALING_FINALIZE' | 'UNLOCK', capsuleId: string, expectedAt?: number }`:

1. **`action === 'SEAL'` (at `sealAt`):**
   - Read `CAP#<capsuleId>|META`. If `status !== 'OPEN'` or `!sealAt` or `sealAt > Date.now() + 2000` (stale schedule from before `extend-seal`), exit no-op.
   - If `(itemCount + privateNoteCount) === 0`: atomically clear `sealAt = null` + `Put EVT#` (`AUTO_SEAL_SKIPPED_EMPTY`) and exit.
   - Else query active `STG#` uploads; enter `SEALING` (`sealFinalizeAt = now + (active > 0 ? 90_000 : 5_000)`), emit `SEALING`, and schedule `SEALING_FINALIZE` at exact `formatSchedulerAt(sealFinalizeAt + 1000)` (only by the winner of `OPEN -> SEALING`, catching `ConflictException` safely).
2. **`action === 'SEALING_FINALIZE'`:**
   - Run idempotent `SEALING -> SEALED` conditional transition (`sealFinalizeAt <= now`). If `now >= unlockAt` (e.g. 60s demo mode), immediately invoke the full `UNLOCK` routine below (including `unlockEmailsSent` guard + SES dispatch).
3. **`action === 'UNLOCK'` (at `unlockAt`):**
   - Run idempotent `SEALED -> UNLOCKED` conditional transition (`unlockAt <= now`), emitting `CAPSULE_UNLOCKED` to `EVT#` (swallowing `ConditionalCheckFailedException` if API lazy-unseal already transitioned status).
   - **Independent Email Dispatch Guard:** Execute conditional update on `META`:
     `SET unlockEmailsSent = :true ConditionExpression: #status = :UNLOCKED AND unlockEmailsSent = :false`
     - Only the winner of this update queries `MEM#` for members with `email` present.
     - For each recipient: if `encryptedSaveToken` exists, call KMS `Decrypt` (`EncryptionContext: { capsuleId, memberId }`) to build Personal Save Link; send email via `SESClient` (`SendEmailCommand`) inside individual `try/catch` (sleeping `1100 ms` between sends to respect `1 msg/sec` SES sandbox limit).
     - Catch `MessageRejected` / `ThrottlingException` per recipient and log warning (never email raw PINs, never fail the unlock, never abort other recipients).
