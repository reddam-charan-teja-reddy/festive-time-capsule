# 07 — Testing, Local Emulation & Verification Plan

**Rule:** **Contract-First TDD.** For every phase, tests derived directly from [01_SHARED_CONTRACTS.md](file:///c:/Users/c9014/Downloads/winteraws/docs/lld/01_SHARED_CONTRACTS.md), [02_DATA_AND_STATE_MACHINE.md](file:///c:/Users/c9014/Downloads/winteraws/docs/lld/02_DATA_AND_STATE_MACHINE.md), and [03_SECURITY_AND_CRYPTO.md](file:///c:/Users/c9014/Downloads/winteraws/docs/lld/03_SECURITY_AND_CRYPTO.md) are written **first**, verified failing, and then satisfied by implementation.

---

## 1. Local Fast-Feedback Stack (`docker-compose.local.yml`)

- **DynamoDB Local** (`amazon/dynamodb-local` on `:8000`) + `scripts/bootstrap-local.ts` creating `FestiveCapsulesTable` with `TTL` config.
- **LocalStack S3** (`localstack/localstack` `SERVICES=s3` on `:4566`) seeded with `MediaBucket` CORS (`ExposeHeaders: ["ETag"]`) & lifecycle rules for real browser presigned `PUT` and 5 MB Multipart tests.
- **Local Worker & Mail Shim:** `ENABLE_LOCAL_SCHEDULER=true` exposes `POST /api/dev/trigger-worker` (calling exact `apps/worker` logic) and an in-memory SES capture inbox endpoint (`GET /api/dev/outbox`, disabled when `NODE_ENV=production`).

---

## 2. Test Pyramid & Exact Required Test Cases

### Level 1: Shared & Unit Tests (`vitest` — `< 5s`)
- [ ] `scrypt` (`N=16384,r=8,p=1`) + `timingSafeEqual` for PIN, Answer Phrase, Entry Passcode; rejects non-`4..6` digit PINs.
- [ ] Answer Phrase `NFKC` + trim + lowercase + whitespace collapse (`"  My  Dog's  Name "` === `"my dog's name"`), rejects `< 3` chars.
- [ ] `256-bit` `base64url` token + `SHA-256` hash; Crockford Base32 6-char `roomCode` generator.
- [ ] MIME allowlist blocks `image/svg+xml`, `text/html`, `application/javascript`, `application/octet-stream`; magic-byte verifier validates real headers vs spoofed MIME extensions (`JPEG`/`PNG`/`WEBP`/`MP4`/`WEBM`/`OGG`/`WAV`/`MP3`).
- [ ] Size/count limits: Voice `<= 40 MB`, Video `<= 250 MB`, Photo `<= 20 MB` (`1..10`), Member drops `<= 30`, Private Notes `<= 20`, Capsule `<= 2 GB`.
- [ ] State machine guard functions & UTC/timezone math (including `+05:30`, `+11:00`, `-08:00` DST).
- [ ] Client `.ics` generator: RFC 5545 `CRLF`, 75-octet folding, escaped `, ; \ \n`, UTC `DTSTART/DTEND`, `VALARM`, embedded Save Link.
- [ ] `resolveDisplayName(memberId)` alias fallback & `MediaRecorder` MIME priority selector.

### Level 2: Backend Integration & Race Tests (NestJS + Worker against DynamoDB Local & LocalStack S3)
- [ ] **Atomic Uniqueness:** `SLUG#` & `CODE#` conditional creation; retry on `CODE#` collision; unified `MEM#<hostId>` creation.
- [ ] **Two-Phase Quota & Concurrency:** Two parallel `presign` requests of `1.2 GB` each → second rejected before upload; two parallel commits hitting `2 GB` → conditional transaction blocks overflow; `STG#` reuse blocked (`ACTIVE -> COMMITTED` once only); `> 3` concurrent active `STG#` blocked per member.
- [ ] **Multipart & Promotion:** Presign `> 20 MB` → upload `5 MB` parts to LocalStack S3 → `complete` runs `ListParts` (`0 < totalPartBytes <= declaredBytes`) + `CompleteMultipartUpload` + `HeadObject` -> commit verifies magic bytes, runs `CopyObject` (`MetadataDirective: 'REPLACE'`, `staging/` → `media/`), deletes `staging/` key; `totalPartBytes > declaredBytes` or `> 250 MB` aborts and returns `413`; `abort` requires `STG#.status === 'ACTIVE'` and clears upload.
- [ ] **Edit/Delete Optimistic Lock & Private Note Mutations:** Concurrent `PATCH` + `DELETE` on same `ITEM#` keeps `META.totalBytes` exact; `PATCH /items` with `addUploadIds` enforces `2 GB` (`totalBytes <= :maxBefore`) & `STG#` single-use; `PATCH`/`DELETE /private-notes` emits zero `EVT#` and keeps `stateVersion` unchanged while updating `privateNoteCount` & `totalBytes`; `UNLOCKED` Host moderation delete succeeds on `ITEM#` and excludes deleted prediction's `VOTE#` from `oracleLeaderboard[]`.
- [ ] **State Machine, Grace Window & Timestamp Validation:**
  - `POST /capsules` rejects `unlockAt < now + 55_000`, `sealAt <= now`, and `sealAt >= unlockAt` (`400 VALIDATION_ERROR`).
  - Manual seal on `0` committed items → `400 EMPTY_CAPSULE` (`STG#`-only items don't count).
  - Manual seal with active `STG#` without `confirmGrace` → `409 ACTIVE_UPLOADS_IN_PROGRESS`; with `confirmGrace: true` → `SEALING` (`+90s`) blocks new `presign`, text-only `POST /items`/`/private-notes`, `PATCH`/`DELETE`, and `extend-seal`, lets pre-existing `STG#` commit, transitions to `SEALED` when last active `STG#` completes OR via lazy-seal after `sealFinalizeAt`.
  - Worker `SEAL` with stale `expectedAt` after `extend-seal` → clean no-op; Worker `SEAL` on empty capsule → clears `sealAt = null` via `REMOVE sealAt`, emits `AUTO_SEAL_SKIPPED_EMPTY`; `SEALING_FINALIZE` after `unlockAt` chains full `UNLOCK` + `unlockEmailsSent` SES dispatch.
  - Simultaneous lazy-unseal (`GET /capsules/:id`) + Worker `UNLOCK` → exact 1 `SEALED -> UNLOCKED` transition, `unlockEmailsSent` guard dispatches SES once, `MessageRejected` on 1 bad email never aborts unlock or other recipients.
- [ ] **Concurrent `stateVersion` & `EVT#` Ordering:** Parallel `POST /items` commits retry cleanly on `stateVersion` conflict and emit sequential `EVT#` entries with zero overwrites or sequence gaps; `GET /events` reconnect with `Last-Event-ID` replays all missed events; expired `EVT#` emits `SYNC_SNAPSHOT`.
- [ ] **Tokens, Email Rotation & Passcode Clearance:** `GET /api/capsules/resolve/:codeOrSlug` receives `cap_pass_<id>` (`hasPasscodeClearance: true`); `rotate-token` / `reset-pin (rotateToken: true)` re-encrypts `encryptedSaveToken`; `PATCH /me/email` with `null` removes `email` + `encryptedSaveToken` and non-null auto-rotates if absent.
- [ ] **Sample Seed Verification:** `seed-sample.ts` puts all sample assets directly under `media/` (never `staging/`).
- [ ] **Viewer Aliases & Votes:** `ALIAS#<viewerId>#` isolated strictly to caller; Prediction vote toggle updates `spotOnCount` / `notEvenCloseCount` atomically (`1` vote per member).

### Level 3: Contract & Harsh Security / Negative Suite
- [ ] **Serializer Redaction Audit:** Fuzz `GET /capsules/:id`, `GET /events`, `GET /me` across all 4 states — verify `*Hash`, `encryptedSaveToken`, `email`, `answerQuestion`, `mediaKeys`, `text`, and Private Note existence NEVER appear when unauthorized or sealed.
- [ ] **Pre-Unlock Leak Attempts:** `GET /reveal` while `SEALED` (`403`), direct S3 object `GET` (`403`), expired Presigned `GET` (`403`), crafted `key: "../other"` rejected, SVG/HTML renamed `.jpg` caught by magic-byte check (`400 MAGIC_BYTE_MISMATCH`).
- [ ] **5-Attempt Lockouts (15 min):** Member PIN, Host PIN, Member Answer Phrase, Host Answer Phrase, and Entry Passcode each lock on attempt 5; attempt 6 with **valid** secret still returns `429`; lockout on Member A does not lock Member B; Answer Phrase reset clears PIN lockout.
- [ ] **Authorization Boundaries:** Member token on `/host/seal` or `/host/extend-seal` (`403`); Capsule A cookie on Capsule B (`403`); Member A deleting Member B's item (`403`); Host & outsider `GET /reveal` see `0` Private Notes meant for `[R1, R2]`; `keepVisibleToSender: false` hides note from sender on `GET /reveal`; `isSample` rejects all mutations (`403 SAMPLE_READ_ONLY`); `?key=` & `PIN` absent from captured logger output.
- [ ] **CSRF & Validation:** All state-changing `/api/*` routes (including `/auth/claim-token`) without `X-Capsule-Client: 1` or from foreign `Origin` rejected (`403`); unknown DTO fields rejected (`400`).
- [ ] **CloudFront Security Headers & `heic2any` CSP:** Verify HSTS/nosniff/DENY/`no-referrer`/CSP present on `/*`, `/api/*`, and `/api/*/events`, and CSP includes `worker-src 'self' blob:`.

### Level 4: Playwright Multi-Context E2E Suite
- [ ] **Party + 60s Time-Lock Full Flow:** Host creates 60s demo capsule -> Guest 1 joins via 6-char Room Code + sets Personal Alias for Host -> Guest 2 joins via `/c/<slug>` -> drops 3-photo stack + audio clip + Public Prediction + Private Note `[Guest 1]` (`keepVisibleToSender: false`) -> Host sees wrapped cards & jiggle lock (zero content) -> Host extends seal (`+15m`) -> Host triggers Seal (verify grace warning if upload open, then 5s countdown) -> wait 60s -> lazy/worker unseal -> Story Mode pauses auto-advance during media playback -> Guest 1 & Host vote *"Spot On!"* / *"Not Even Close!"* -> Guest 1 sees Private Note, Host & Guest 2 see **0** Private Notes.
- [ ] **Phone-Change Recovery (3 Paths + Host):** Fresh Incognito context recovers via (1) `?key=` Save Link (`?key=` stripped from URL), (2) Reclaim + PIN, (3) Forgot PIN + mixed-case spaced Answer Phrase -> old PIN fails, new PIN works -> Personal Aliases intact! Repeat for Host recovery.
- [ ] **Cross-Timezone Check:** Open same capsule in Playwright contexts `Asia/Kolkata`, `America/Los_Angeles`, `Australia/Sydney` — verify identical countdown & accurate local + occasion TZ badge.
- [ ] **Sample Capsule & Mobile Viewport:** Cold click *"Explore Sample Revealed Capsule"* on `/` works in `< 2s`; `390×844` mobile layout has no horizontal overflow or unreachable buttons.

### Level 5: CDK Assertions & Live `ap-southeast-2` Cloud Verification
- [ ] **CDK Synth Assertions:** Verify single stack in `ap-southeast-2`, `MediaBucket` versioning disabled & CORS `ExposeHeaders` contains `ETag`, `CodeBucket` versioned w/ Lambda policy, `WebFunction` bare string `FunctionName`, `ApplicationManaged` default mode with `SERVE_STATIC_SPA=true` & `TRUST_XFF_RIGHTMOST=true` (and optional `enableCloudFront=true` with `IamAuth` OAC, `ApiOriginRequestPolicy`, CloudFront Function on `/*` only), KMS `Decrypt` + `GenerateDataKey*` + `DescribeKey` on roles, `WorkerFn` `5m` timeout + DLQ, zero Glacier / `Lambda@Edge` / `us-east-1` resources.
- [ ] **Live Cloud Smoke (Post-`cdk deploy`):**
  1. `GET https://<appUrl>/` (`200`, Helmet/CloudFront CSP/HSTS headers present) & `GET https://<appUrl>/api/health` (`200`).
  2. `GET https://<appUrl>/api/demo/sample-capsule` loads & plays real S3 media.
  3. Direct S3 URL returns `403` (and direct `*.lambda-web.ap-southeast-2.on.aws` URL returns `403` when `ENABLE_CLOUDFRONT=true`).
  4. **60s Live AWS Canary:** Create 60s demo capsule -> upload `> 20 MB` video (verifies live S3 CORS `ETag` Multipart Upload + KMS `CompleteMultipartUpload`!) + photo + prediction + private note -> download `.ics` -> Host seals -> wait 60s -> verify EventBridge Worker CloudWatch log unlocked it + verified sandbox email arrived + Story Mode/Voting/Private Note ACLs work.
  5. **Hackathon Demo Video Check:** `< 3:00` walkthrough cleanly demonstrates problem, zero-login UX, AWS architecture (`CloudFront`, `Lambda Web Functions`, `DynamoDB`, `S3+KMS`, `EventBridge Scheduler`, `SES`), and 60s reveal.
