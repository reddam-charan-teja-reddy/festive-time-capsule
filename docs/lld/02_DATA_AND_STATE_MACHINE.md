# 02 — DynamoDB Data Model & State Machine

## 1. Single-Table Design (`FestiveCapsulesTable`)

- **Billing:** `PAY_PER_REQUEST` (On-Demand), `PointInTimeRecovery`: optional off in dev / on in prod if desired, **TTL Attribute:** `ttl` (epoch seconds, enabled on table for `STG#`, `EVT#`, `RL#`).
- **Primary Key:** `PK` (String), `SK` (String). **No GSIs required** because `SLUG#`, `CODE#`, and `TOK#` lock/lookup items execute O(1) `GetItem` and atomic `TransactWriteItems` uniqueness!

| Entity | PK | SK | Attributes |
| :--- | :--- | :--- | :--- |
| **Capsule Meta** | `CAP#<capsuleId>` | `META` | `capsuleId`, `slug`, `roomCode`, `title`, `theme`, `customThemeLabel?`, `status`, `sealAt?`, `unlockAt`, `sealingStartedAt?`, `sealFinalizeAt?`, `sealedAt?`, `unlockedAt?`, `unlockEmailsSent` (`false`), `occasionTimezone`, `hostMemberId`, `settings` (`{ allowedTypes, allowPrivateNotes, maxDropsPerMember, maxPrivateNotes, entryPasscodeHash? }`), `totalBytes` (`0`), `itemCount` (`0`), `privateNoteCount` (`0`), `stateVersion` (`1`), `sealScheduleName?`, `finalizeScheduleName?`, `unlockScheduleName?`, `isSample?`, `createdAt`, `updatedAt` |
| **Slug Lock** | `SLUG#<slug>` | `LOCK` | `capsuleId`, `slug`, `createdAt` |
| **RoomCode Lock** | `CODE#<roomCode>` | `LOCK` | `capsuleId`, `roomCode`, `createdAt` |
| **Token Lookup** | `TOK#<sha256>` | `LOOKUP` | `capsuleId`, `memberId`, `role` (`HOST\|MEMBER`), `createdAt` |
| **Member (incl. Host)** | `CAP#<capsuleId>` | `MEM#<memberId>` | `memberId`, `role` (`HOST\|MEMBER`), `displayName`, `pinHash`, `answerQuestion`, `answerHash`, `tokenHash`, `encryptedSaveToken?`, `email?`, `joinedAt`, `lastSeenAt`, `dropCount` (`0`), `privateNoteCount` (`0`), `failedPinAttempts` (`0`), `pinLockedUntil` (`0`), `failedAnswerAttempts` (`0`), `answerLockedUntil` (`0`) |
| **Viewer Alias** | `CAP#<capsuleId>` | `ALIAS#<viewerId>#<targetId>` | `viewerId`, `targetId`, `aliasName`, `updatedAt` |
| **Staging Upload** | `CAP#<capsuleId>` | `STG#<uploadId>` | `uploadId`, `memberId`, `kind` (`ITEM\|NOTE\|PATCH_ITEM`), `mode` (`SINGLE\|MULTIPART`), `targetId?`, `mediaCategory`, `mimeType`, `stagingKey`, `declaredBytes`, `s3UploadId?`, `status` (`ACTIVE\|COMMITTED\|ABORTED`), `createdAt`, `expiresAt`, `ttl` |
| **Contribution** | `CAP#<capsuleId>` | `ITEM#<ulid>` | `itemId` (ULID), `authorMemberId`, `creditedName?`, `type`, `text?`, `targetName?`, `mediaItems` (`[{ key, mimeType, sizeBytes, order }]`), `totalBytes`, `spotOnCount` (`0`), `notEvenCloseCount` (`0`), `createdAt`, `updatedAt` |
| **Private Note** | `CAP#<capsuleId>` | `NOTE#<ulid>` | `noteId` (ULID), `senderMemberId`, `recipientMemberIds[]`, `keepVisibleToSender`, `attachmentType`, `text?`, `mediaItems[]`, `totalBytes`, `createdAt`, `updatedAt` |
| **Vote** | `CAP#<capsuleId>` | `VOTE#<itemId>#<voterId>` | `itemId`, `voterMemberId`, `verdict`, `createdAt`, `updatedAt` |
| **SSE Event** | `CAP#<capsuleId>` | `EVT#<pad12(seq)>` | `seq`, `type`, `payload` (JSON string, public-safe), `createdAt`, `ttl` (`nowSec + 3600`) |
| **Rate Limit (Window)** | `RL#<scope>#<key>` | `WIN#<bucket>` | `attempts`, `ttl` |
| **Passcode Lockout** | `RL#PASS#<capsuleId>#<ipHash>` | `LOCK` | `attempts`, `lockedUntil`, `ttl` |

---

## 2. Core Access Patterns

1. **Resolve `/c/:slug` or `CODE`:** `GetItem(SLUG#<slug>, LOCK)` or `GetItem(CODE#<roomCode>, LOCK)` → `capsuleId` → `GetItem(CAP#<id>, META)`.
2. **Claim `?key=` token:** `GetItem(TOK#<sha256(token)>, LOOKUP)` → verify `capsuleId` + read `MEM#<memberId>`.
3. **Load Capsule Room (`GET /capsules/:id`):** `Query(PK = CAP#<id>, SK begins_with('MEM#'))` + `Query(PK = CAP#<id>, SK begins_with('ITEM#'))` + `GetItem(CAP#<id>, META)`.
4. **Load Caller Context (`GET /me`):** `GetItem(CAP#<id>, MEM#<callerId>)` + `Query(SK begins_with('ALIAS#<callerId>#'))` + filter caller's `ITEM#` / `NOTE#` (only when `OPEN`).
5. **Load Reveal (`GET /reveal`):** `Query(SK begins_with('ITEM#'))` + `Query(SK begins_with('VOTE#'))` (build `oracleLeaderboard[]` strictly from `VOTE#` items whose `itemId` exists in the returned `ITEM#` set, preventing deleted prediction votes from corrupting tallies) + (if authenticated caller) `Query(SK begins_with('NOTE#'))` filtered in memory by ACL.
6. **SSE Delta Sync:** `GetItem(CAP#<id>, META)` (`stateVersion`) → if `stateVersion > lastSeq`, `Query(PK = CAP#<id>, SK > EVT#<pad12(lastSeq)>, SK <= EVT#999999999999)`.

---

## 3. Atomic Transactions & Race-Free State Machine

### A. Create Capsule (`TransactWriteItems` — 5 items)
1. `Put SLUG#<slug>|LOCK` (`attribute_not_exists(PK)`)
2. `Put CODE#<roomCode>|LOCK` (`attribute_not_exists(PK)`) — retry up to 5× with fresh code on `TransactionCanceledException` if `CODE#` collided
3. `Put CAP#<id>|META` (`attribute_not_exists(PK)`)
4. `Put CAP#<id>|MEM#<hostId>` (`attribute_not_exists(PK)`)
5. `Put TOK#<hostTokenHash>|LOOKUP` (`attribute_not_exists(PK)`)

### B. State Transitions & `ConditionExpression` Rules

```text
  [OPEN] ──(seal w/ active STG#)──▶ [SEALING (grace 90s)] ──(last STG# done OR now>=sealFinalizeAt)──▶ [SEALED] ──(now>=unlockAt)──▶ [UNLOCKED]
     │                                                                                                   ▲
     └────────────────────(seal w/ 0 active STG#: 5s countdown)──────────────────────────────────────────┘
```

1. **Extend Seal (`OPEN -> OPEN`):**
   - When setting a timestamp (`newSealAt !== null`): `Update META SET sealAt = :newSealAt, updatedAt = :now ADD stateVersion :one` + `Put EVT#<pad12(nextSeq)>` (`ConditionExpression: #status = :OPEN AND stateVersion = :expectedVer AND :newSealAt > :now AND :newSealAt < unlockAt`, retry up to 5× on `stateVersion` conflict).
   - When clearing to manual-only (`newSealAt === null`): `Update META REMOVE sealAt SET updatedAt = :now ADD stateVersion :one` (`ConditionExpression: #status = :OPEN AND stateVersion = :expectedVer`). *(Never write `SET sealAt = :null`, because `attribute_exists(sealAt)` treats DynamoDB `{ NULL: true }` as existing!)*
2. **Initiate Seal (`OPEN -> SEALING`):**
   - Query `STG#` (`status = ACTIVE AND expiresAt > :now`).
   - Manual Seal: if active `STG#` count > 0 and `!confirmGrace`, return `409 ACTIVE_UPLOADS_IN_PROGRESS` with uploader names.
   - `TransactWriteItems` (with 5× retry on `stateVersion` conflict):
     - `Update META SET #status = :SEALING, sealingStartedAt = :now, sealFinalizeAt = :finalizeAt, updatedAt = :now ADD stateVersion :one`
     - `ConditionExpression: #status = :OPEN AND stateVersion = :expectedVer AND (itemCount > :zero OR privateNoteCount > :zero)` *(for auto-seal also require `attribute_exists(sealAt) AND sealAt <= :now`)*
     - `Put EVT#<pad12(nextSeq)>` (`type: 'SEALING'`, `attribute_not_exists(PK)`)
3. **Auto-Seal Empty Capsule Guard (Worker Only):**
   - `TransactWriteItems`: `Update META REMOVE sealAt SET updatedAt = :now ADD stateVersion :one` (`ConditionExpression: #status = :OPEN AND attribute_exists(sealAt) AND sealAt <= :now AND itemCount = :zero AND privateNoteCount = :zero AND stateVersion = :expectedVer`) + `Put EVT#<pad12(nextSeq)>` (`AUTO_SEAL_SKIPPED_EMPTY`, `attribute_not_exists(PK)`).
4. **Finalize Seal (`SEALING -> SEALED`):**
   - Triggered by: (a) EventBridge `finalize` schedule at exact `sealFinalizeAt + 1000` ms, (b) `POST /items` or `/private-notes` commit when active `STG#` count reaches `0` during `SEALING`, or (c) lazy-seal on any read/write when `now >= sealFinalizeAt`.
   - `TransactWriteItems` (with 5× retry on `stateVersion` conflict):
     - `Update META SET #status = :SEALED, sealedAt = :now, updatedAt = :now ADD stateVersion :one`
     - `ConditionExpression: #status = :SEALING AND stateVersion = :expectedVer AND (sealFinalizeAt <= :now OR :noActiveStaging = :true)`
     - `Put EVT#<pad12(nextSeq)>` (`CAPSULE_SEALED`, `attribute_not_exists(PK)`)
   - Immediately run full `UNLOCK` transition (including email dispatch in Worker) if `now >= unlockAt` (for 60s demo mode).
5. **Unseal (`SEALED -> UNLOCKED`):**
   - Identical in Worker Lambda & Lazy-Unseal:
   - `TransactWriteItems` (with 5× retry on `stateVersion` conflict):
     - `Update META SET #status = :UNLOCKED, unlockedAt = :now, updatedAt = :now ADD stateVersion :one`
     - `ConditionExpression: #status = :SEALED AND stateVersion = :expectedVer AND unlockAt <= :now`
     - `Put EVT#<pad12(nextSeq)>` (`CAPSULE_UNLOCKED`, `attribute_not_exists(PK)`)
   - Email Idempotency Guard (Worker only): `Update META SET unlockEmailsSent = :true ConditionExpression: #status = :UNLOCKED AND unlockEmailsSent = :false`.

### C. Two-Phase Upload & Commit Transactions
1. **Presign (`POST /uploads/presign`):**
   - Verify `META.status === 'OPEN'`.
   - Query `STG#` (`status = ACTIVE AND expiresAt > now`): assert member active count `< 3` and `META.totalBytes + sum(activeStg.declaredBytes) + declaredBytes <= 2_147_483_648`.
   - Put `STG#<uploadId>` (`status: 'ACTIVE'`, `expiresAt: now + 900_000`, `ttl: floor((now + 86_400_000)/1000)`).
2. **Commit (`POST /items` or `POST /private-notes`):**
   - Deduplicate `uploadIds` first; verify every referenced `uploadId` belongs to `(capsuleId, callerId)` with `status === 'ACTIVE'` and `(META.status === 'OPEN' || (META.status === 'SEALING' && stg.createdAt <= META.sealingStartedAt && now <= META.sealFinalizeAt))`.
   - Perform S3 `HeadObject` + magic-byte check + `CopyObject` (`staging/` → `media/`, `MetadataDirective: 'REPLACE'`) + `DeleteObject` (`staging/`).
   - Compute `:maxBefore = 2_147_483_648 - actualBytes` in TypeScript (DynamoDB `ConditionExpression` forbids `+` arithmetic!).
   - Execute `TransactWriteItems` (public `ITEM#` retries up to 5× on `stateVersion` conflict):
     - For each `uploadId`: `Update STG# SET #status = :COMMITTED ConditionExpression: #status = :ACTIVE AND memberId = :callerId`
     - `Put ITEM#<ulid>` (or `NOTE#<ulid>`) `ConditionExpression: attribute_not_exists(PK)`
     - If public `ITEM#`: `Update META ADD totalBytes :bytes, itemCount :one, stateVersion :one` + `Put EVT#<pad12(nextSeq)>` (`ITEM_ADDED`, `attribute_not_exists(PK)`), with `ConditionExpression: (#status = :OPEN OR (#status = :SEALING AND :now <= sealFinalizeAt)) AND totalBytes <= :maxBefore AND stateVersion = :expectedVer`.
     - If `NOTE#`: `Update META ADD totalBytes :bytes, privateNoteCount :one` (**NEVER** bump `stateVersion` or write `EVT#`—prevents Private Note timing leakage!), with `ConditionExpression: (#status = :OPEN OR (#status = :SEALING AND :now <= sealFinalizeAt)) AND totalBytes <= :maxBefore`.
     - `Update MEM#<callerId> ADD <dropCount|privateNoteCount> :one` (`ConditionExpression: <counter> < :maxAllowed`).
3. **Edit / Delete (`PATCH` / `DELETE /items/:itemId` and `PATCH` / `DELETE /private-notes/:noteId`):**
   - Deduplicate `addUploadIds` (on `PATCH`, verify `1 <= keepMediaKeys.length + addUploadIds.length <= 10`, run `HeadObject` + magic-byte + `staging/ -> media/` promotion for new uploads).
   - Read current `ITEM#`/`NOTE#` (`expectedOldBytes`), verify ownership (`authorMemberId`/`senderMemberId === callerId`) and `META.status === 'OPEN'` — except `DELETE /items/:itemId` also permits Host or Author moderation delete when `META.status === 'UNLOCKED'` (never `PrivateNote` deletion after seal!).
   - Compute `deltaBytes = newTotalBytes - expectedOldBytes`; if `deltaBytes > 0`, compute `:maxBefore = 2_147_483_648 - deltaBytes`.
   - `TransactWriteItems`:
     - On `PATCH`: flip `addUploadIds` `STG#` (`ACTIVE -> COMMITTED`); conditional `Update ITEM#/NOTE#` (`totalBytes = :expectedOldBytes`); `Update META` (`ConditionExpression: #status = :OPEN` + `totalBytes <= :maxBefore` if `delta > 0`, bumping `stateVersion` + `Put EVT#` ONLY for public `ITEM#`, never `NOTE#`).
     - On `DELETE`: conditional `Delete ITEM#/NOTE#` (`totalBytes = :expectedOldBytes`); `ConditionCheck META (#status = :expectedStatus)`; `Update META` (`ADD totalBytes :negOldBytes, <itemCount|privateNoteCount> -1` + `stateVersion :one` & `Put EVT#` ONLY for public `ITEM#`); `Update MEM#<ownerId> ADD <dropCount|privateNoteCount> -1` (only when `OPEN`, or keep historical `dropCount` unchanged on `UNLOCKED` moderation).
   - Delete removed S3 `media/` keys **only after** `TransactWriteItems` succeeds.
4. **Vote (`POST /items/:itemId/vote`):**
   - Read existing `VOTE#<itemId>#<voterId>`; if `existing?.verdict === newVerdict`, return current counts as an idempotent no-op.
   - Else `TransactWriteItems`: `ConditionCheck(META, #status = :UNLOCKED)` + `ConditionCheck(ITEM, #type = :PREDICTION)` + conditional `Put`/`Update VOTE#<itemId>#<voterId>` + atomic `Update ITEM ADD spotOnCount :d1, notEvenCloseCount :d2`.

### D. Sample Capsule Seed Protection
- Sample capsule has `isSample: true` on `META` (`CAP#sample-festive-2026`). Every mutation route rejects if `meta.isSample === true` (`403 SAMPLE_READ_ONLY`).
