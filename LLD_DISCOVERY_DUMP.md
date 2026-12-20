# Festive Time Capsule — Consolidated Low-Level Discovery Dump

**Purpose:** Exhaustive, deduplicated pre-design discovery capturing every low-level requirement, edge case, security invariant, AWS integration constraint, frontend media/UX trap, and test requirement before producing the formal Low-Level Design (LLD) and starting implementation.  
**Source Inputs:** Synthesized & audited across Security/Identity, Backend/Data, AWS Infrastructure, Frontend/Media, and QA/Test discovery audits against [DESIGN_SPEC.md](file:///c:/Users/c9014/Downloads/winteraws/DESIGN_SPEC.md) and [AGENTS.md](file:///c:/Users/c9014/Downloads/winteraws/AGENTS.md).

---

## 1. Common & Cross-Cutting Invariants

### 1.1 Zero-Account, Capsule-Scoped Identity
- **No Global Coupling:** No global user table, no login wall, no OAuth, no cross-capsule identity linkage. Every `memberId` belongs strictly to one `capsuleId`.
- **Host Unified as Member:** At capsule creation, Host is created as `MEM#<hostMemberId>` (`role: 'HOST'`) linked via `META.hostMemberId` so the Host naturally participates in roster presence, personal aliases, drops, prediction votes, and private note delivery without privilege confusion.
- **Emails Strictly Optional:** `email` / `hostEmail` are never required for creation, joining, contributing, private notes, or unlocking.
- **Entry Passcode vs. Save Link:** If a Host sets an optional **Capsule Entry Passcode**, anonymous visitors must pass it before viewing the room or joining—while returning users holding a valid `?key=<token>` Save Link bypass the entry passcode door.
- **Sample Capsule Immutability:** Pre-seeded sample capsule (`isSample: true`) rejects all mutations (`POST`/`PATCH`/`DELETE` items, notes, joins, aliases, PIN resets, host seal/extend, presigned uploads) with `403 SAMPLE_READ_ONLY`.

### 1.2 Forward-Only State Machine & Timing Rules
- **Valid Transitions:** `OPEN -> SEALING -> SEALED -> UNLOCKED` (and direct `OPEN -> SEALED` only if skipping grace when 0 active uploads exist; still uses brief `SEALING` 5s sync window or direct transition). Never revert `status` or reduce `unlockAt` once `SEALED`.
- **Timestamp Invariants:**
  - All timestamps stored and compared in **UTC epoch ms** (or ISO-8601 `Z`), using trusted `serverNow` only (never client clock). Every read returns `serverNow` so clients correct local clock skew.
  - Creation/Extension invariants: `unlockAt >= now + 55_000` (supports **Demo 60s Mode** while blocking pre-unlocked/past capsules); if `sealAt` is set, `now < sealAt < unlockAt`.
- **Empty-Capsule Seal Guard:** Sealing requires `committedCount = (itemCount + privateNoteCount) > 0` (`STAGING` uploads excluded).
  - *Manual Host Seal:* Returns `400 EMPTY_CAPSULE` if `0`.
  - *Auto-Seal (`sealAt` reached with `0` items):* Worker Lambda MUST **not** seal and MUST **not** retry-loop; atomically clears `sealAt = null` and emits `AUTO_SEAL_SKIPPED_EMPTY`.
- **Active-Upload Grace Window (`OPEN -> SEALING`):**
  - If active `STG#` uploads exist (`status = ACTIVE && expiresAt > now && createdAt > now - 300_000`), manual seal without `confirmGrace` returns `409 ACTIVE_UPLOADS_IN_PROGRESS` (listing uploader display names).
  - Entering `SEALING` sets `sealFinalizeAt = now + 90_000` (grace) or `now + 5_000` (clean countdown).
  - While `SEALING`: **reject** new `/uploads/presign`, new items without a pre-existing `STG#`, `extend-seal`, and `PATCH`/`DELETE` on committed items; **allow** completing pre-existing `STG#` uploads (`createdAt <= sealingStartedAt && now <= sealFinalizeAt`).
- **Triple-Safe `SEALING -> SEALED` Finalization:**
  1. EventBridge one-shot safety net scheduled at `ceil_minute(sealFinalizeAt)`.
  2. Immediate transition attempt when the last active `STG#` commits during grace.
  3. **Lazy-Seal:** Any `GET /capsules/:id`, `/events`, `/reveal`, or `POST /items` seeing `status === 'SEALING' && now >= sealFinalizeAt` atomically transitions `SEALING -> SEALED` (and chains to `UNLOCKED` if `now >= unlockAt` in 60s demo mode).
- **Dual-Check Lazy Unseal (`SEALED -> UNLOCKED`):** Both EventBridge Worker Lambda and API reads (`GET /capsules/:id`, `/reveal`, `/events`, `POST /vote`) run the identical conditional transition (`#status = :SEALED AND unlockAt <= :now`), swallowing `ConditionalCheckFailedException` as a safe race no-op.

### 1.3 Media Limits, Quotas & Code Identifiers
- **Format & Size Ceilings:**
  - **Voice:** `<= 10 min` soft guidance (`<= 25 MB` target), hard cap **`40 MB`**; MIME: `audio/webm`, `audio/mp4`, `audio/mpeg`, `audio/ogg`, `audio/wav`.
  - **Video:** `<= 10 min` soft guidance (`<= 150 MB` target), hard cap **`250 MB`** (S3 Multipart if `> 20 MB`); MIME: `video/mp4`, `video/webm`, `video/quicktime`.
  - **Photos:** Multi-photo drops (`1..10` images/drop), hard cap **`20 MB`/image**; MIME: `image/jpeg`, `image/png`, `image/webp`.
  - **Explicitly Blocked MIME:** `image/svg+xml`, `text/html`, `application/javascript`, `application/octet-stream`, executables.
- **Per-Member & Per-Capsule Caps:**
  - Member public drops: default `15`, Host-configurable `1..30`. Member Private Notes: hard cap `20`.
  - Active concurrent `STG#` uploads per member: max `3` (prevents staging-bomb DoS).
  - Capsule storage: soft UI warning at `1 GB`, hard atomic ceiling **`2 GB` (`2_147_483_648` bytes)** across all committed public + private media.
- **Collision-Free Identifiers:**
  - `itemId` / `noteId`: **ULID** (time-sortable + O(1) addressable).
  - `roomCode`: 6-char unambiguous Crockford Base32 (`[2-9A-HJ-NP-Z]`, ~729M space) with conditional uniqueness lock.
  - `slug`: sanitized title + CSPRNG random suffix (`<title>-<6chars>`), never pure title.

### 1.4 Standardized Error Taxonomy
All API errors return structured JSON `{ code, message, details? }` (never raw AWS SDK errors or stack traces):
- `CAPSULE_NOT_FOUND`, `PASSCODE_REQUIRED`, `SAMPLE_READ_ONLY`, `CAPSULE_SEALING`, `CAPSULE_SEALED`, `CAPSULE_LOCKED`, `EMPTY_CAPSULE`, `ACTIVE_UPLOADS_IN_PROGRESS`, `QUOTA_EXCEEDED`, `INVALID_MIME`, `PAYLOAD_TOO_LARGE`, `PIN_LOCKED`, `ANSWER_LOCKED`, `RATE_LIMITED`, `FORBIDDEN`.

---

## 2. Security, Cryptography & Abuse Hardening

### 2.1 Credentials, Hashing & Token Hygiene
- **PINs (`Host PIN`, `Member PIN`):** `^\d{4,6}$`. Hashed with **16-byte CSPRNG salt + `node:crypto` `scrypt`** (explicit bounded `N=16384, r=8, p=1, keylen=64` to prevent Lambda memory DoS) verified via `crypto.timingSafeEqual`.
- **Recovery Answer Phrases & Entry Passcode:** Normalize via `Unicode NFKC -> trim -> lowercase -> collapse whitespace` (plus min length `>= 3` chars for phrases), then salted `scrypt` + `timingSafeEqual`.
- **Save Link & Host Link Tokens:** `256-bit` CSPRNG (`base64url`, 43 chars). Store **only `SHA-256(token)`** in `TOK#<sha256>` and `MEM#.tokenHash`.
  - *Exception for Optional Email Reminders:* If a member/host opts into email, store `encryptedSaveToken` encrypted with the project's `ap-southeast-2` **AWS KMS key** (decrypted *only* inside Worker Lambda when sending the unlock email) so original WhatsApp bookmarks remain valid AND no plaintext token sits in DynamoDB.
  - *Token Rotation:* Support explicit Save Link rotation (and optional rotation on PIN reset) via atomic `Delete(old TOK#)` + `Put(new TOK#)` + `Update(MEM#.tokenHash)`.
  - *Transport Hygiene:* `?key=<token>` is stripped from the browser URL immediately via `history.replaceState` and submitted in the `POST /api/auth/claim-token` body (never query strings on API/calendar requests); server logs redact `token`, `key`, `pin`, `answer`, and `Cookie`.
- **Browser Convenience Session:** `POST /join`, `/reclaim`, `/auth/claim-token`, `/host/auth` set a signed **`HttpOnly; Secure; SameSite=Lax`** capsule-scoped cookie **`cap_sess_<capsuleId>`** (`{ capsuleId, memberId, role, iat, exp }`). Using capsule-scoped cookies avoids multi-tab overwrites, prevents XSS token theft, bypasses CloudFront `Authorization` stripping, and works natively with `EventSource` SSE. Protect state-changing routes with `Origin`/`Referer` + custom header (`X-Capsule-Client: 1`) CSRF checks.

### 2.2 Brute-Force Lockouts & Distributed Rate Limiting
- **Per-Target Atomic Lockouts (both Host & Member on `MEM#`, plus `RL#PASS#` for Entry Passcode):**
  - **5 failed attempts -> 15-minute lockout** (`failedPinAttempts` / `pinLockedUntil`, `failedAnswerAttempts` / `answerLockedUntil`, `RL#PASS#<capsuleId>#<ipHash>`).
  - Lockout check MUST run *before* checking the secret (even a valid PIN fails during the 15-min cooldown); successful auth or Answer Phrase reset clears counter to `0`.
  - *Lockout DoS Mitigation:* Keep Personal Save Link (`?key=`) and Answer Phrase functional if an outsider deliberately locks out a member's PIN, and only fetch `answerQuestion` on-demand via `GET /members/:id/recovery-question` (never exposed in public roster).
- **Distributed IP Rate Limiting:** Enforced via DynamoDB `RL#` bucketed counters (in-memory NestJS limiters fail across concurrent Lambda sandboxes) trusting only CloudFront-verified viewer IP headers (`CloudFront-Viewer-Address`). Gate `resolve/:codeOrSlug`, `POST /capsules`, `verify-passcode`, `join`, `reclaim`, `reset-pin`, `uploads/presign`, and concurrent SSE connections per IP.

### 2.3 Authorization, Isolation & Media Integrity
- **Strict Capsule Binding:** Every `/api/capsules/:id/*` handler verifies `session.capsuleId === params.id`.
- **Private Note ACLs:**
  - `POST /private-notes` deduplicates `recipientMemberIds` (`1..N`) and verifies every ID exists in `MEM#` of the same `capsuleId`.
  - Private Notes are **omitted completely** from public item counts, wrapped-keepsake feeds, and SSE broadcasts (no existence/recipient leakage).
  - `GET /reveal` returns a Private Note (and mints its per-caller Presigned `GET` URLs) **only** when `status === 'UNLOCKED' && now >= unlockAt` AND (`caller.memberId ∈ recipientMemberIds` OR (`caller.memberId === senderMemberId && keepVisibleToSender === true`)). Host has **zero** override access.
- **Pre-Seal Author-Only Access:** `PATCH`/`DELETE` on items/notes and author preview Presigned `GET` URLs require `status === 'OPEN' && authorMemberId === caller.memberId`.
- **S3 Upload Security & Lifecycle Fix:**
  - Presign endpoint generates S3 keys server-side (`staging/<capsuleId>/<memberId>/<uploadId>/<file>`).
  - **Single `PUT` (`<= 20 MB`):** Signs exact `ContentLength` & `ContentType` into the URL.
  - **Multipart (`> 20 MB`, `<= 250 MB`):** Client uploads parts only; backend executes `ListParts` (verifying cumulative size `<= 250 MB`) + `CompleteMultipartUpload`.
  - **Commit Verification & Prefix Promotion (Critical):** On commit, backend MUST run `HeadObject` (confirm true size) + byte-range `GetObject(0..4096)` **magic-byte verification** against declared MIME, then **`CopyObject` from `staging/` -> `media/<capsuleId>/<itemId|noteId>/<uuid>`** and **`DeleteObject` the `staging/` key** (otherwise the 24h `staging/` lifecycle rule would wipe committed memories!).
  - **Presigned `GET` Hardening:** Minted ONLY on `UNLOCKED` (or `OPEN` for author preview) with `<= 15 min` TTL, forcing `ResponseContentType` (from verified MIME) and `ResponseContentDisposition: inline` (never raw S3 bucket URLs).
- **Email & Shared-Device Abuse Guards:** Never expose `email`/`hostEmail` in any GET/SSE payload; cap optional email updates to prevent SES spam via 60s demo capsules; always display authenticated `authorMemberId` alongside `creditedName` (`"Shared by Aarav for Dadi"`).

---

## 3. Data Model & API Contracts

### 3.1 DynamoDB Single-Table Design (`FestiveCapsulesTable`, On-Demand)

| Entity | PK | SK | Key Attributes & Notes |
| :--- | :--- | :--- | :--- |
| **Capsule** | `CAP#<capsuleId>` | `META` | `capsuleId`, `slug`, `roomCode`, `title`, `theme`, `status`, `sealAt?`, `unlockAt`, `sealingStartedAt?`, `sealFinalizeAt?`, `sealedAt?`, `unlockedAt?`, `unlockEmailsSent` (bool), `hostMemberId`, `settings` (`{ allowedTypes[], maxDropsPerMember, maxPrivateNotes, entryPasscodeHash?, occasionTimezone }`), `totalBytes`, `itemCount`, `privateNoteCount`, `stateVersion` (atomic int), `sealScheduleName?`, `unlockScheduleName?`, `isSample?`, `createdAt`, `updatedAt` |
| **Slug Lock** | `SLUG#<slug>` | `LOCK` | `capsuleId`, `slug`, `createdAt` (atomic `attribute_not_exists(PK)` uniqueness + O(1) resolve) |
| **RoomCode Lock** | `CODE#<roomCode>` | `LOCK` | `capsuleId`, `roomCode`, `createdAt` (atomic `attribute_not_exists(PK)` uniqueness + O(1) resolve) |
| **Token Lookup** | `TOK#<sha256>` | `LOOKUP` | `capsuleId`, `memberId`, `role` (`HOST\|MEMBER`), `createdAt` |
| **Member (incl. Host)** | `CAP#<capsuleId>` | `MEM#<memberId>` | `memberId`, `role` (`HOST\|MEMBER`), `displayName`, `pinHash`, `answerQuestion`, `answerHash`, `tokenHash`, `encryptedSaveToken?` (KMS, only if email set), `email?`, `joinedAt`, `lastSeenAt`, `dropCount`, `privateNoteCount`, `failedPinAttempts`, `pinLockedUntil`, `failedAnswerAttempts`, `answerLockedUntil` |
| **Viewer Alias** | `CAP#<capsuleId>` | `ALIAS#<viewerId>#<targetId>` | `viewerId`, `targetId`, `aliasName`, `updatedAt` |
| **Staging Upload** | `CAP#<capsuleId>` | `STG#<uploadId>` | `uploadId`, `memberId`, `kind` (`ITEM\|NOTE\|PATCH_ITEM`), `targetId?`, `expectedKeys[]`, `declaredBytes`, `s3UploadId?`, `status` (`ACTIVE\|COMMITTED\|ABORTED`), `createdAt`, `expiresAt`, `ttl` |
| **Contribution** | `CAP#<capsuleId>` | `ITEM#<ulid>` | `itemId` (ULID), `authorMemberId`, `creditedName?`, `type` (`VOICE\|VIDEO\|PHOTO_SET\|PREDICTION`), `text?`, `targetName?`, `mediaItems[]` (`{ key, mimeType, sizeBytes, order }`), `totalBytes`, `spotOnCount`, `notEvenCloseCount`, `createdAt`, `updatedAt` |
| **Private Note** | `CAP#<capsuleId>` | `NOTE#<ulid>` | `noteId` (ULID), `senderMemberId`, `recipientMemberIds[]`, `keepVisibleToSender`, `attachmentType`, `text?`, `mediaItems[]`, `totalBytes`, `createdAt`, `updatedAt` |
| **Vote** | `CAP#<capsuleId>` | `VOTE#<itemId>#<voterId>` | `itemId`, `voterMemberId`, `verdict` (`SPOT_ON\|NOT_EVEN_CLOSE`), `createdAt`, `updatedAt` |
| **SSE Event Log** | `CAP#<capsuleId>` | `EVT#<pad12(stateVersion)>` | `seq`, `type`, `payload` (strictly public-safe redacted JSON), `createdAt`, `ttl` (`now + 3600s`) |
| **Rate Limit** | `RL#<scope>#<key>` | `WIN#<bucket>` | `attempts`, `lockedUntil?`, `ttl` |

### 3.2 Atomic Transaction & Concurrency Rules
- **Capsule Creation:** Single `TransactWriteItems` writing `SLUG#`, `CODE#`, `CAP#/META`, `CAP#/MEM#<hostId>`, and `TOK#<hostTokenHash>`; retry `roomCode` on `TransactionCanceledException`.
- **Two-Phase Upload Quota:**
  - *Presign:* Query `ACTIVE` `STG#` (`expiresAt > now`) → verify `META.totalBytes + sum(activeStg) + declaredBytes <= 2 GB` & member active `STG#` `< 3`.
  - *Commit:* `TransactWriteItems` flipping `STG#` (`ACTIVE -> COMMITTED` prevents double-commit), inserting `ITEM#<ulid>`/`NOTE#<ulid>`, incrementing `META.totalBytes`, `itemCount`/`privateNoteCount`, `stateVersion` (guarded by `#status = :OPEN` or active `SEALING` grace + `<= 2 GB`), and incrementing `MEM#.dropCount` / `privateNoteCount` (`< max`).
- **Concurrent `PATCH`/`DELETE` Protection:** Optimistic lock on `ITEM.totalBytes = :expectedOldBytes` inside `TransactWriteItems` updating `META.totalBytes` by `:delta` and `MEM#.dropCount` (deleting removed `media/` S3 objects only *after* transaction succeeds).
- **Atomic Prediction Votes:** Conditional `Put` (new vote) or conditional `Update` (`verdict = :old`, toggle) paired in `TransactWriteItems` with `ITEM` `spotOnCount`/`notEvenCloseCount` `ADD` increments.

### 3.3 Complete API Surface (`/api/*`)
- **Validation:** Global NestJS `ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true })`; explicit allowlist response DTO serializers so sensitive fields (`*Hash`, `email`, `answerQuestion`, `mediaKeys`, `text`) are physically omitted when unauthorized/sealed.
- **Endpoints:**
  - *Health & Demo:* `GET /api/health` · `GET /api/demo/sample-capsule`
  - *Capsules & Host:* `POST /api/capsules` · `GET /api/capsules/resolve/:codeOrSlug` · `POST /api/capsules/:id/verify-passcode` · `GET /api/capsules/:id` *(metadata + wrapped keepsakes + lazy-seal/lazy-unseal)* · `POST /api/capsules/:id/host/auth` · `GET /api/capsules/:id/host/recovery-question` · `POST /api/capsules/:id/host/reset-pin` · `PATCH /api/capsules/:id/host/extend-seal` · `POST /api/capsules/:id/host/seal`
  - *Auth, Members & Aliases:* `POST /api/auth/claim-token` · `POST /api/capsules/:id/join` · `POST /api/capsules/:id/reclaim` · `GET /api/capsules/:id/members/:memberId/recovery-question` · `POST /api/capsules/:id/reset-pin` · `POST /api/capsules/:id/rotate-token` · `POST /api/capsules/:id/logout` · `GET /api/capsules/:id/me` *(caller profile, aliases, own `OPEN` items/notes w/ author preview URLs)* · `PATCH /api/capsules/:id/me/email` · `POST /api/capsules/:id/presence` · `PUT /api/capsules/:id/aliases/:targetMemberId` · `DELETE /api/capsules/:id/aliases/:targetMemberId`
  - *Multipart & Single Uploads:* `POST /api/capsules/:id/uploads/presign` · `POST /api/capsules/:id/uploads/:uploadId/part-urls` · `POST /api/capsules/:id/uploads/:uploadId/complete` · `POST /api/capsules/:id/uploads/:uploadId/abort`
  - *Items, Notes & Reveal:* `POST /api/capsules/:id/items` · `PATCH /api/capsules/:id/items/:itemId` · `DELETE /api/capsules/:id/items/:itemId` · `POST /api/capsules/:id/private-notes` · `PATCH /api/capsules/:id/private-notes/:noteId` · `DELETE /api/capsules/:id/private-notes/:noteId` · `GET /api/capsules/:id/reveal` · `POST /api/capsules/:id/items/:itemId/vote`
  - *Live Stream:* `GET /api/capsules/:id/events` *(SSE)*

### 3.4 SSE Cross-Sandbox Architecture
- Because Lambda Web Functions have no sticky routing and EventBridge Worker runs in a separate Lambda, SSE handlers poll `GetItem(CAP#<id>, META).stateVersion` every `1.5–2s` (plus local `EventEmitter` fast-path) and replay `EVT# > lastSeq` (or emit `SYNC_SNAPSHOT` on reconnect/`Last-Event-ID` miss).
- Set `timeoutSeconds: 900`, emit `: keepalive\n\n` every `15s` (beats CloudFront 30s idle cut), and cleanly close stream at `~840s` with `retry: 1000`.
- Presence tracked via `MEM#.lastSeenAt` (online `< 45s`); `PRESENCE_UPDATED` emitted only on actual online-set changes.

---

## 4. AWS Infrastructure & Integrations (`ap-southeast-2`, Free Plan)

### 4.1 CDK & New AWS Experience Guardrails
- **Single-Stack `ap-southeast-2` Only:** `env: { account: '385723259321', region: 'ap-southeast-2' }`. **Never** create a `us-east-1` CDK stack or `crossRegionReferences: true` (`cloudformation:*`/`ssm:*` blocked in `us-east-1`). Global `cloudfront.Distribution` deploys cleanly inside the `ap-southeast-2` stack using default `*.cloudfront.net` TLS.
- **Bootstrap & Banned Features:** Bootstrap `aws://385723259321/ap-southeast-2` once. Never use `Lambda@Edge`, `StackSets`, multi-Region KMS/replication, S3 `GLACIER`/`DEEP_ARCHIVE` (`FreeTierSCP` denies), or Paid-only services (MediaConvert, Transcribe, SMS). Scope all IAM/resource policies to project `385723259321` (`ManagedAccountResourceControlPolicy`). Pin exact `aws-cdk` version in `devDependencies`.

### 4.2 Lambda Web Functions (`nodejs24.x`, `arm64`)
- **CFN `FunctionName` Trap (`ROLLBACK_FAILED`):** `Ref` on `AWS::Lambda::WebFunction` returns the ARN—pass the **bare function name string** (`<= 64` chars, globally unique across Regions) to `WebFunctionRevision` and `WebFunctionEndpoint`, and add explicit `.addDependency(webFunction)`.
- **Dedicated Code Bucket:** Do NOT use the CDK bootstrap bucket. Create a dedicated **versioned** S3 code bucket granting `lambda.amazonaws.com` `s3:GetObject` + `s3:GetObjectVersion` conditioned on `aws:SourceAccount` and `ArnLike: { "aws:SourceArn": "arn:aws:lambda:ap-southeast-2:385723259321:web-function/*" }`, wired with `BucketDeployment` (`extract: false, prune: false`) and `Fn.select(0, objectVersionIds)`.
- **NestJS Build & Runtime Rules:**
  - Node 24 native type-stripping fails on NestJS `experimentalDecorators`/`emitDecoratorMetadata` → compile NestJS (`tsc`/`webpack`) **before** `npm ci --omit=dev`.
  - Root `index.js` (`"type": "module"`) MUST exist at ZIP root (`<= 512 MB`), parsing `process.env.AWS_LAMBDA_HTTP_ENDPOINT` (`app.listen(port, host)` — no `PORT` env var, no `serverless-express`).
  - `@aws-sdk/*` is **not** preinstalled — bundle all SDK packages in the ZIP.
  - Pure-JS deps only (`node:crypto` `scrypt`, no native x64/Windows addons like `argon2`/`sharp` unless built for `linux/arm64`).
  - `EndpointType: "HomeRegion"`, `AutoDeploymentMode: "LatestRevision"` (omit `RevisionWeights`), `TimeoutSeconds: 900` (in `ServiceConfig`), `ScalingConfig.MaxEnvironments` unset (prevents cold burst `429 Platform.EndpointMaxEnvThrottle`).

### 4.3 CloudFront Single-Origin Routing & OAC
- **OAC for Lambda Web Function:** Endpoint `AuthType: "IamAuth"`, OAC `OriginAccessControlOriginType: "lambda"`, `SigningProtocol: "sigv4"`, **`SigningBehavior: "always-amz-auth"`** (automatically signs `POST`/`PUT`/`PATCH` with `UNSIGNED-PAYLOAD`), plus `AWS::Lambda::ResourcePolicy` on `WebFunction.attrFunctionArn` (`ResourceArn` property, `lambda:InvokeWebFunctionEndpoint`, conditioned on `aws:SourceAccount` + `aws:SourceArn` distribution ARN).
- **Behaviors & Header Traps:**
  - `/api/*`: `AllowedMethods.ALLOW_ALL`, `CachePolicy.CACHING_DISABLED`, **`OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER`** (using `ALL_VIEWER` causes `404` on Web Functions!), `origin.readTimeout: Duration.seconds(60)`, `compress: false` on `/api/*/events`. (Using `HttpOnly` cookie avoids `CachingDisabled` stripping `Authorization` headers!)
  - `/*` (S3 Frontend SPA via S3 OAC): **Do NOT** use distribution-level `CustomErrorResponses` (`403/404 -> /index.html`), which breaks `/api/*` JSON errors! Attach a **CloudFront Function** (`viewer-request`) on `/*` ONLY to rewrite extensionless paths to `/index.html`.
- **Response Headers Policy:** `StrictTransportSecurity`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `ContentSecurityPolicy` allowing Media Bucket `https://<mediaBucket>.s3.ap-southeast-2.amazonaws.com` in `connect-src`, `img-src`, `media-src` (+ `blob:` for live MediaRecorder).

### 4.4 S3 Media Bucket, KMS, EventBridge Scheduler & SES
- **S3 Media Bucket:** `BlockPublicAccess.BLOCK_ALL`, `enforceSSL: true`, **versioning OFF** (prevents delete markers on 24h lifecycle purge), separate from Frontend bucket (avoids CDK circular dependency).
  - **CORS:** `Methods: [GET, PUT, HEAD]`, `AllowedOrigins: [https://<distDomain>, http://localhost:5173 (dev)]`, `AllowedHeaders: ['*']`, **`ExposeHeaders: ['ETag', 'x-amz-request-id', 'x-amz-id-2']`** (missing `ETag` breaks Multipart Upload!).
  - **SDK v3 Checksum Fix:** Instantiate `S3Client` with `requestChecksumCalculation: 'WHEN_REQUIRED'` so presigned URLs don't require unexpected `x-amz-checksum-crc32` headers.
  - **Lifecycle:** `staging/` `Expiration: 1 day` + `AbortIncompleteMultipartUpload: 1 day` (no Glacier).
  - **KMS:** Single-Region CMK (`bucketKeyEnabled: true`); grant NestJS Web Function & Worker roles **`kms:Decrypt` AND `kms:GenerateDataKey*`** (`CompleteMultipartUpload` fails with `403` without `kms:Decrypt`!); omit `ServerSideEncryption: 'aws:kms'` on presigned/`CreateMultipartUpload` calls so bucket default applies cleanly.
- **EventBridge Scheduler (`ap-southeast-2`):**
  - `at(yyyy-mm-ddThh:mm:ss)` (NO `Z`, NO ms!), `ScheduleExpressionTimezone: 'UTC'`, `FlexibleTimeWindow: { Mode: 'OFF' }`, `ActionAfterCompletion: 'DELETE'`.
  - Scheduler IAM trust scoped to **ScheduleGroup ARN** (`scheduler:arn/.../schedule-group/<group>`); NestJS needs `iam:PassRole` (`iam:PassedToService: scheduler.amazonaws.com`).
  - `UpdateSchedule` overwrites omitted fields (always pass full object), and on `extend-seal` `ResourceNotFoundException` fallback to `CreateSchedule` if still `OPEN`.
- **Amazon SES (`ap-southeast-2`):**
  - Sandbox: both `From` and `To` must be verified (case-sensitive!), max `200/day`, `1 msg/sec`. Worker Lambda commits `SEALED -> UNLOCKED` first, guards dispatch via atomic `unlockEmailsSent = true`, then sends emails in per-recipient `try/catch` (throttled `<= 1/sec`) isolating `MessageRejected`.

---

## 5. Frontend, Media Capture & UX Requirements (React + Vite + Tailwind)

### 5.1 Screen & Interactive State Inventory
- **Home (`/`):** Primary *"Start a Festive Capsule"* CTA, 6-char uppercase Room Code bar + *"Scan QR"* modal (`BarcodeDetector` + `jsQR` fallback for Safari/Firefox), 1-click **"Explore Sample Revealed Capsule"** (with demo PIN shown), optional dismissible `localStorage` recent-capsule chips.
- **Create (`/create`):** Title + 5 Theme presets with live visual preview (supports pre-fill from *"Seal Next Year's Capsule"*), dual UTC/local timestamp step (`sealAt` + `unlockAt` + *"Demo Test Mode: Unlocks in 60s"*), customizable toggles/soft limits/optional Entry Passcode, Host Name/PIN/Answer Phrase/optional Email, immediate **Host Share Kit** (Invite Link, oversized 6-char code, high-contrast white-backed QR `>=16px` quiet zone + Full-Screen QR mode, Host Secret Link warning + Copy + `.ics` + WhatsApp nudge).
- **Join / Reclaim / Forgot-PIN (`/c/:slug`):** Auto-claim & strip `?key=` via `replaceState`, optional Entry Passcode gate, Join form + **Post-Join "Save Your Spot" Sheet** (Personal Save Link, WhatsApp self-share, client-side `.ics`), Reclaim Spot modal + Forgot-PIN modal with **15-min lockout countdown UI**, Host Reclaim modal.
- **Open Room (`OPEN | SEALING`):** Header (live `sealAt` countdown, SSE status badge, identity & email drawer), Host Controls (`+15m/+1h/+24h/custom`, *"Seal Early"* with active-upload grace modal & irreversibility confirm), Live Roster with online dots & **inline Personal Alias popover** (centralized `resolveDisplayName(memberId)` applied everywhere), Spoiler-Free **Wrapped Keepsakes Feed** (tactile theme-matched cards with jiggle + warm tooltip), **My Drops** edit/delete drawer, quota pills (`4/15`, `1 GB` warn, `2 GB` block), synchronized 90s grace banner + 5s lock animation.
- **Keepsake Composer:** Tabs filtered by Host rules (`Voice`, `Video`, `Photo Drop`, `Prediction`, `Private Note`), *"Recorded with / for: [Name]"* attribution toggle (auto-resets on submit!), Private Note 1-on-1 or multi-select sub-group picker + *"Visible to me on Reveal Day"* toggle, unified live stage progress UI.
- **Sealed Vault (`SEALED`):** Themed locked vault, zero-drift timer (auto-polls `GET /capsules/:id` at `00:00:00`), alias-resolved contributor counts, `.ics` / Save Link / optional email tools, ongoing Reclaim/Alias access.
- **Reveal Day (`UNLOCKED`):** Celebration burst + 4 tabs: (1) **Story / Watch-Together Mode** (auto-advance pauses during media playback + **TV/Projector mode**), (2) **Memory Board** (filters + multi-photo lightbox), (3) **Prediction Arena** (optimistic *"Spot On!" / "Not Even Close!"* votes + Group Oracle leaderboard), (4) **Private Notes Corner** (unauth prompt reveals zero existence info) + *"Seal Next Year's Capsule"* CTA.

### 5.2 Cross-Browser 10-Min Media, HEIC, EXIF & Multipart UX
- **In-App WebView Banner:** Detect `WhatsApp|Instagram|FBAN|FBAV` UAs and show a dismissible banner (*"Open in Safari/Chrome for mic/camera recording & calendar saves"*).
- **`MediaRecorder` Compatibility & Memory Hygiene:**
  - Probe `MediaRecorder.isTypeSupported()` preferring `video/mp4` / `audio/mp4` first (iOS Safari playback compatibility 1 year later), falling back to `video/webm` / `audio/webm` -> `audio/ogg`; strip `;codecs=...` before presign; assemble chunks cleanly on `onstop` for iOS Safari.
  - Constrain `getUserMedia` (`1280×720 @ 24–30fps`, `videoBitsPerSecond ~1.5–2 Mbps`, `audioBitsPerSecond ~64–96 kbps`) so 10-min video stays `~115–150 MB` (never 1 GB OOM).
  - Real-time byte & `10:00` timer auto-stop (`~240 MB` video / `~38 MB` audio); `URL.revokeObjectURL` cleanup; **`WakeLock` API** during record/upload; listen to `MediaStreamTrack.onended` / `visibilitychange` to **auto-save partial chunks as playable draft** if interrupted by a phone call!
- **Client Image Pipeline:** Detect iPhone `.heic`/`.heif` (convert client-side on demand or warn cleanly before upload), preserve portrait **EXIF orientation** (`createImageBitmap(..., { imageOrientation: 'from-image' })`), compress max 2 images concurrently to avoid mobile Safari OOM.
- **Playback Fallback:** On `<audio>`/`<video>` `MEDIA_ERR_SRC_NOT_SUPPORTED` / `MEDIA_ERR_DECODE`, render clean download-to-device fallback card backed by Presigned `GET` URL.
- **Multipart Uploader (`> 20 MB`):** **5 MB parts**, max **2–3 concurrent `PUT`s**, exponential backoff retries (`1s..8s`), `offline`/`online` pause-resume, `XHR` byte progress, strict `ETag` response header check, explicit **Cancel -> `abort` API call**, `beforeunload` warning while `isUploading`.

### 5.3 Client-Side `.ics`, SSE Resync & Mobile Polish
- **Client-Side `.ics`:** Built in browser from authenticated state (never sending `?key=` in a `GET` query string!) with `CRLF`, 75-octet folding, RFC 5545 escaped `\n , ; \`, UTC `DTSTART/DTEND`, and `VALARM`.
- **SSE Resync:** Debounce `onerror` banner (`3s`), re-fetch `GET /capsules/:id` on reconnect and `visibilitychange === 'visible'` (iOS kills background SSE), fallback to `12s` polling if SSE fails repeatedly.
- **A11y & Thumb Reachability:** Bottom 40% mobile action zone, `>= 44×44px` tap targets, `prefers-reduced-motion` support, modal focus traps, `aria-live="polite"` timers/status.

---

## 6. Testing, Local Emulation & Verification Plan Requirements

### 6.1 Local Fast-Feedback Stack vs Live `ap-southeast-2`
- **Local:** Vite (`:5173`) + NestJS (`:3000`) + **DynamoDB Local** (`amazon/dynamodb-local:8000` seeded with identical table/locks) + **LocalStack S3** (`:4566` with `ExposeHeaders: ["ETag"]` for real browser multipart upload testing!) + dev-only local EventBridge/SES shim (`POST /api/dev/trigger-worker` + in-memory mail capture).
- **Live AWS Milestone:** Real CDK deploy to `ap-southeast-2` verifying CloudFront OAC + SSE keepalive, Lambda Web Function `nodejs24.x` `arm64`, S3 KMS + Lifecycle, EventBridge `at()`, and verified-email SES sandbox.

### 6.2 Mandatory Test Matrix
1. **Unit Tests:** `scrypt` + `timingSafeEqual`; Unicode/whitespace Answer Phrase normalization; `base64url` 256-bit token & SHA-256 hashing; PIN/RoomCode validation; MIME allowlist blocking SVG/HTML; size/count ceilings; state machine forbidden transitions; UTC/DST/half-hour (`+05:30`) date math; RFC 5545 `.ics` escaping & folding.
2. **Integration Tests (DynamoDB Local + LocalStack S3):** `TransactWriteItems` slug/roomCode collision retry; O(1) `TOK#` resolve & rotation; two-phase quota race (`2 GB` & `15/30` caps); `PATCH`/`DELETE` optimistic `totalBytes` locking; Viewer Alias `viewerId` isolation; Prediction vote toggle atomic counts; `staging/ -> media/` copy+delete promotion; Worker Lambda stale-`sealAt` no-op, empty-capsule `sealAt` clear, and `unlockEmailsSent` idempotency + SES `MessageRejected` per-recipient isolation.
3. **Contract & Security Negative Tests:** Strict DTO whitelist + response serializer redaction audit; pre-unlock `403` on `/reveal` & direct S3 URLs; expired Presigned `GET` (`15m`); spoofed presign MIME / oversized multipart `HeadObject -> 413`; **5-attempt / 15-min lockout** (even valid secret rejected during cooldown) across Member PIN, Host PIN, Member Answer Phrase, Host Answer Phrase, and Entry Passcode; cross-capsule & cross-member `403`; Private Note zero-leakage (even from Host) & `keepVisibleToSender: false` check; XSS payload neutralization & `?key=` log redaction.
4. **Playwright E2E Tests:** Multi-context live party (create, QR/code join, personal alias, multi-photo + audio, jiggle lock check, Host extend + active-upload grace + 5s seal countdown, 60s demo auto-unlock, Story Mode auto-advance pause on media, Prediction voting, Private Note ACL verification, phone-change recovery via all 3 paths + Host recovery, cross-timezone contexts, Sample Capsule read-only test).
5. **Cloud Smoke & Demo Readiness:** Live CloudFront `/*` & `/api/health`, 60s EventBridge Worker CloudWatch verification, direct S3/Lambda-endpoint `403` verification, `< 3:00` demo video flow & cold-judge test.
