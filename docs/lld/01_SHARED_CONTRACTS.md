# 01 — Shared Contracts (`packages/shared`)

All APIs, validation rules, error codes, limits, and DTO shapes live in `packages/shared` as **single-source-of-truth TypeScript types and Zod schemas** shared across `apps/api`, `apps/worker`, and `apps/web`.

---

## 1. Canonical Enums & Constants

```ts
export const CapsuleStatus = ['OPEN', 'SEALING', 'SEALED', 'UNLOCKED'] as const;
export type CapsuleStatus = (typeof CapsuleStatus)[number];

export const ThemePreset = [
  'CHRISTMAS_HEARTH',
  'NEW_YEAR_MIDNIGHT',
  'LOHRI_BONFIRE',
  'PONGAL_HARVEST',
  'CUSTOM',
] as const;
export type ThemePreset = (typeof ThemePreset)[number];

export const ContributionType = ['VOICE', 'VIDEO', 'PHOTO_SET', 'PREDICTION'] as const;
export type ContributionType = (typeof ContributionType)[number];

export const PrivateNoteAttachmentType = ['TEXT', 'VOICE', 'VIDEO', 'PHOTO_SET'] as const;
export type PrivateNoteAttachmentType = (typeof PrivateNoteAttachmentType)[number];

export const MemberRole = ['HOST', 'MEMBER'] as const;
export type MemberRole = (typeof MemberRole)[number];

export const VoteVerdict = ['SPOT_ON', 'NOT_EVEN_CLOSE'] as const;
export type VoteVerdict = (typeof VoteVerdict)[number];

export const SseEventType = [
  'SYNC_SNAPSHOT',
  'MEMBER_JOINED',
  'PRESENCE_UPDATED',
  'ITEM_ADDED',
  'ITEM_UPDATED',
  'ITEM_DELETED',
  'SEAL_EXTENDED',
  'AUTO_SEAL_SKIPPED_EMPTY',
  'SEALING',
  'CAPSULE_SEALED',
  'CAPSULE_UNLOCKED',
  'VOTE_UPDATED',
] as const;
```

### Limits & Allowlists (`packages/shared/src/limits.ts`)

| Constant | Value | Enforcement Point |
| :--- | :--- | :--- |
| `PIN_REGEX` | `/^\d{4,6}$/` | Host & Member PIN create/reclaim/reset |
| `ROOM_CODE_ALPHABET` | `'23456789ABCDEFGHJKLMNPQRSTUVWXYZ'` (30 chars, length 6) | Capsule creation & resolve normalize (`toUpperCase`) |
| `MIN_ANSWER_PHRASE_LEN` | `3` (after `NFKC` + trim + lowercase + space collapse); max `120` | Host & Member Recovery Answer |
| `MAX_VOICE_BYTES` | `40 * 1024 * 1024` (40 MB; UI soft target 25 MB / 10 min) | Presign + `HeadObject` |
| `MAX_VIDEO_BYTES` | `250 * 1024 * 1024` (250 MB; UI soft target 150 MB / 10 min) | Presign + `ListParts` + `HeadObject` |
| `MAX_PHOTO_BYTES` | `20 * 1024 * 1024` (20 MB per photo; `1..10` photos/drop) | Presign + `HeadObject` |
| `MULTIPART_THRESHOLD_BYTES` | `20 * 1024 * 1024` (20 MB) | Presign switcher |
| `MULTIPART_PART_SIZE_BYTES` | `5 * 1024 * 1024` (5 MB, max 50 parts) | Presign + `part-urls` + `ListParts` |
| `MAX_DROPS_PER_MEMBER_DEFAULT` | `15` (Host-configurable `1..30`) | Item commit transaction |
| `MAX_PRIVATE_NOTES_PER_MEMBER` | `20` | Private Note commit transaction |
| `MAX_ACTIVE_STAGING_PER_MEMBER` | `3` (TTL 15 min per `STG#`) | Presign gate |
| `CAPSULE_SOFT_WARN_BYTES` | `1024 * 1024 * 1024` (1 GB) | UI indicator |
| `CAPSULE_HARD_MAX_BYTES` | `2 * 1024 * 1024 * 1024` (2 GB) | Presign + Commit transaction |
| `SEALING_GRACE_MS` | `90_000` (with active uploads) / `5_000` (no active uploads) | `OPEN -> SEALING` |
| `MIN_UNLOCK_LEAD_MS` | `55_000` (allows 60s Demo Test Mode) | Create capsule |
| `PRESIGN_PUT_TTL_SEC` | `900` (15 min) | Upload presign |
| `PRESIGN_GET_TTL_SEC` | `900` (15 min) | Author preview / Reveal GET |
| `LOCKOUT_MAX_ATTEMPTS` | `5` (cooldown `900_000` ms = 15 min) | Member/Host PIN, Answer, Entry Passcode |

### MIME Allowlists & Magic-Byte Requirements

```ts
export const ALLOWED_MIME_BY_KIND = {
  VOICE: ['audio/webm', 'audio/mp4', 'audio/mpeg', 'audio/ogg', 'audio/wav'],
  VIDEO: ['video/mp4', 'video/webm', 'video/quicktime'],
  PHOTO: ['image/jpeg', 'image/png', 'image/webp'],
} as const;
// Explicitly BLOCKED everywhere: image/svg+xml, text/html, application/javascript, application/octet-stream
```

Magic-byte inspection (`0..4096` bytes via `GetObject` Range on S3 staging object before commit):
- `image/jpeg`: `FF D8 FF`
- `image/png`: `89 50 4E 47 0D 0A 1A 0A`
- `image/webp`: `RIFF` (`52 49 46 46`) at 0 + `WEBP` (`57 45 42 50`) at 8
- `audio/webm` / `video/webm`: EBML header `1A 45 DF A3`
- `audio/mp4` / `video/mp4` / `video/quicktime`: ISO BMFF `ftyp` (`66 74 79 70`) at offset 4 (rejecting non-media brands)
- `audio/ogg`: `OggS` (`4F 67 67 53`)
- `audio/wav`: `RIFF` + `WAVE`
- `audio/mpeg`: `ID3` (`49 44 33`) or MPEG frame sync (`FF FB` / `FF F3` / `FF F2`)

---

## 2. Error Contract

```ts
export const ErrorCode = [
  'VALIDATION_ERROR',
  'CAPSULE_NOT_FOUND',
  'PASSCODE_REQUIRED',
  'INVALID_PASSCODE',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'SAMPLE_READ_ONLY',
  'CAPSULE_SEALING',
  'CAPSULE_SEALED',
  'CAPSULE_LOCKED',
  'EMPTY_CAPSULE',
  'ACTIVE_UPLOADS_IN_PROGRESS',
  'QUOTA_EXCEEDED',
  'INVALID_MIME',
  'MAGIC_BYTE_MISMATCH',
  'PAYLOAD_TOO_LARGE',
  'PIN_LOCKED',
  'ANSWER_LOCKED',
  'PASSCODE_LOCKED',
  'RATE_LIMITED',
  'INVALID_CREDENTIALS',
  'DUPLICATE_CONFLICT',
] as const;

export interface ApiErrorResponse {
  code: (typeof ErrorCode)[number];
  message: string;
  details?: {
    retryAfterSec?: number;
    attemptsRemaining?: number;
    activeUploaders?: string[];
  };
}
```

---

## 3. Authoritative REST & SSE Endpoint Contracts

Every request DTO uses strict validation (`whitelist: true, forbidNonWhitelisted: true`). All timestamps in JSON are UTC epoch milliseconds (`number`) plus optional IANA `occasionTimezone` string (`string`, e.g. `Asia/Kolkata`).

### A. Health & Demo
| Method & Path | Auth | Request | Response (`200`) |
| :--- | :--- | :--- | :--- |
| `GET /api/health` | Public | — | `{ ok: true, serverNow, deps: { ddb: 'ok', s3: 'ok' } }` |
| `GET /api/demo/sample-capsule` | Public | — | Full read-only `RevealResponse` for pre-seeded sample capsule + `{ demoCredentials: { sampleRecipientName, samplePin } }` *(voting & Sample Private Note unlock run strictly in client demo state; all server mutations on `isSample: true` return `403 SAMPLE_READ_ONLY`)* |

### B. Capsule Lifecycle & Host Controls
| Method & Path | Auth | Request Body | Response | Errors |
| :--- | :--- | :--- | :--- | :--- |
| `POST /api/capsules` | Public (IP RL) | `{ title, theme, customThemeLabel?, sealAt?: number \| null, unlockAt: number, isDemoMode?: boolean, occasionTimezone, allowedTypes: ContributionType[], allowPrivateNotes: boolean, maxDropsPerMember: number (1..30), entryPasscode?: string, hostDisplayName, hostPin, hostAnswerQuestion, hostAnswerPhrase, hostEmail? }` | `201` `{ capsule, member (HOST), hostSecretLink }` *(also sets `cap_sess_<id>` & `cap_pass_<id>` `HttpOnly` cookies)* | `VALIDATION_ERROR` (`unlockAt >= now + 55_000`, `now < sealAt < unlockAt`), `RATE_LIMITED` |
| `GET /api/capsules/resolve/:codeOrSlug` | Public (IP RL) | — | `200` `{ capsuleId, slug, title, theme, status, requiresPasscode: boolean, hasPasscodeClearance: boolean }` | `CAPSULE_NOT_FOUND`, `RATE_LIMITED` |
| `POST /api/capsules/:id/verify-passcode` | Public (IP RL + `RL#PASS`) | `{ entryPasscode: string }` | `200` `{ ok: true }` *(sets `cap_pass_<id>` `HttpOnly` cookie)* | `INVALID_PASSCODE`, `PASSCODE_LOCKED` |
| `GET /api/capsules/:id` | Passcode cookie (if required) OR valid session | — | `200` `CapsulePublicView` *(executes lazy-seal / lazy-unseal first; NEVER returns item `text`, `mediaItems`, `email`, or any Private Note metadata)* | `CAPSULE_NOT_FOUND`, `PASSCODE_REQUIRED` |
| `POST /api/capsules/:id/host/auth` | Passcode optional (Host bypass) | `{ pin: string }` | `200` `{ member (HOST), isHost: true }` *(sets `cap_sess_<id>` & `cap_pass_<id>`)* | `INVALID_CREDENTIALS`, `PIN_LOCKED` |
| `GET /api/capsules/:id/host/recovery-question` | Passcode clearance (IP RL) | — | `200` `{ answerQuestion: string }` | `CAPSULE_NOT_FOUND`, `PASSCODE_REQUIRED`, `RATE_LIMITED` |
| `POST /api/capsules/:id/host/reset-pin` | Public (IP RL) | `{ answerPhrase: string, newPin: string, rotateToken?: boolean }` | `200` `{ member (HOST), hostSecretLink? }` *(sets `cap_sess_<id>` & `cap_pass_<id>`)* | `INVALID_CREDENTIALS`, `ANSWER_LOCKED` |
| `PATCH /api/capsules/:id/host/extend-seal` | `HOST` session | `{ sealAt: number \| null }` *(must be `> now` & `< unlockAt`)* | `200` `{ sealAt, stateVersion }` | `FORBIDDEN`, `CAPSULE_SEALING`, `CAPSULE_SEALED`, `SAMPLE_READ_ONLY` |
| `POST /api/capsules/:id/host/seal` | `HOST` session | `{ confirmGrace?: boolean }` | `200` `{ status: 'SEALING', sealFinalizeAt, stateVersion }` | `EMPTY_CAPSULE`, `ACTIVE_UPLOADS_IN_PROGRESS` (`details.activeUploaders`), `CAPSULE_SEALING`, `CAPSULE_SEALED`, `SAMPLE_READ_ONLY` |

### C. Auth, Members & Viewer-Private Aliases
| Method & Path | Auth | Request Body | Response |
| :--- | :--- | :--- | :--- |
| `POST /api/auth/claim-token` | Public (IP RL) | `{ token: string }` *(client strips `?key=` first)* | `200` `{ capsuleId, slug, memberId, role }` *(sets `cap_sess_<id>` + passcode clearance cookie)* |
| `POST /api/capsules/:id/join` | `OPEN` + Passcode clearance | `{ displayName, pin, answerQuestion, answerPhrase, email? }` | `201` `{ member, personalSaveLink }` *(sets `cap_sess_<id>`; blocks if `SEALED`/`UNLOCKED`)* |
| `POST /api/capsules/:id/reclaim` | Passcode clearance | `{ memberId, pin }` *(rejects `HOST`; Host uses `/host/auth`)* | `200` `{ member }` *(sets `cap_sess_<id>`)* |
| `GET /api/capsules/:id/members/:memberId/recovery-question` | Passcode clearance (IP RL) | — | `200` `{ answerQuestion }` |
| `POST /api/capsules/:id/reset-pin` | Passcode clearance | `{ memberId, answerPhrase, newPin, rotateToken?: boolean }` *(rejects `HOST`; Host uses `/host/reset-pin`)* | `200` `{ member, personalSaveLink? }` *(sets `cap_sess_<id>`)* |
| `POST /api/capsules/:id/rotate-token` | `MEMBER`/`HOST` session | — | `200` `{ personalSaveLink }` *(re-encrypts `encryptedSaveToken` if `email` exists)* |
| `POST /api/capsules/:id/logout` | Any | — | `200` `{ ok: true }` *(clears `cap_sess_<id>`)* |
| `GET /api/capsules/:id/me` | `MEMBER`/`HOST` session | — | `200` `{ member (with hasEmail: boolean), aliases: Record<string,string>, ownItems[] (with 15m preview URLs ONLY if OPEN), ownPrivateNotes[] (ONLY if OPEN) }` |
| `PATCH /api/capsules/:id/me/email` | `MEMBER`/`HOST` session | `{ email: string \| null }` | `200` `{ hasEmail: boolean, personalSaveLink? }` *(auto-rotates save token if setting email when `encryptedSaveToken` is absent; `null` removes both `email` & `encryptedSaveToken`)* |
| `POST /api/capsules/:id/presence` | `MEMBER`/`HOST` session | — | `204` |
| `PUT /api/capsules/:id/aliases/:targetMemberId` | `MEMBER`/`HOST` session | `{ aliasName: string (1..40) }` | `200` `{ targetMemberId, aliasName }` |
| `DELETE /api/capsules/:id/aliases/:targetMemberId` | `MEMBER`/`HOST` session | — | `200` `{ targetMemberId, removed: true }` |

### D. Uploads (Single PUT & Multipart)
| Method & Path | Auth | Request Body | Response |
| :--- | :--- | :--- | :--- |
| `POST /api/capsules/:id/uploads/presign` | `MEMBER`/`HOST` + `OPEN` | `{ kind: 'ITEM'\|'NOTE'\|'PATCH_ITEM', targetId?: string, mediaCategory: 'VOICE'\|'VIDEO'\|'PHOTO', mimeType, sizeBytes, filenameHint? }` | `201` `{ uploadId, mode: 'SINGLE'\|'MULTIPART', stagingKey, expiresAt, putUrl?, s3UploadId?, partSizeBytes?, partUrls?: [{ partNumber, url }] }` *(returns all initial `partUrls` `1..ceil(size/5MB)` for multipart)* |
| `POST /api/capsules/:id/uploads/:uploadId/part-urls` | Owner + (`OPEN` \| active `SEALING` grace `stg.createdAt <= sealingStartedAt && now <= sealFinalizeAt`) | `{ partNumbers: number[] }` | `200` `{ partUrls: [{ partNumber, url }] }` |
| `POST /api/capsules/:id/uploads/:uploadId/complete` | Owner + (`OPEN` \| active `SEALING` grace) | `{ parts: [{ partNumber, eTag }] }` | `200` `{ uploadId, stagingKey, verifiedBytes, verifiedMime }` *(verifies `0 < totalPartBytes <= declaredBytes`)* |
| `POST /api/capsules/:id/uploads/:uploadId/abort` | Owner (`STG#.status === 'ACTIVE'` only) | — | `200` `{ aborted: true }` |

### E. Contributions, Private Notes, Reveal & Voting
| Method & Path | Auth | Request Body | Response |
| :--- | :--- | :--- | :--- |
| `POST /api/capsules/:id/items` | Member + (`OPEN` or active `SEALING` grace) | `{ type, text?, targetName?, creditedName?, uploadIds?: string[] }` | `201` `{ item (author view) }` |
| `PATCH /api/capsules/:id/items/:itemId` | Author + `OPEN` | `{ text?, targetName?, creditedName?, keepMediaKeys?: string[], addUploadIds?: string[] }` | `200` `{ item }` |
| `DELETE /api/capsules/:id/items/:itemId` | Author + `OPEN` (or Author/Host if `UNLOCKED` moderation) | — | `200` `{ deleted: true }` |
| `POST /api/capsules/:id/private-notes` | Member + (`OPEN` or active `SEALING` grace) | `{ recipientMemberIds: string[] (1..20), keepVisibleToSender: boolean, attachmentType, text?, uploadIds?: string[] }` | `201` `{ noteId }` |
| `PATCH /api/capsules/:id/private-notes/:noteId` | Sender + `OPEN` | `{ recipientMemberIds?, keepVisibleToSender?, text?, keepMediaKeys?, addUploadIds? }` | `200` `{ note }` |
| `DELETE /api/capsules/:id/private-notes/:noteId` | Sender + `OPEN` | — | `200` `{ deleted: true }` |
| `GET /api/capsules/:id/reveal` | Passcode clearance (`UNLOCKED` only; optional session for Private Notes) | — | `200` `{ capsule, serverNow, members: RosterMemberStub[], items: RevealedItem[], privateNotes: RevealedPrivateNote[] (empty if no session or none authorized), oracleLeaderboard: [{ memberId, displayName, spotOnVotes, totalVotes }] }` |
| `POST /api/capsules/:id/items/:itemId/vote` | Member + `UNLOCKED` | `{ verdict: 'SPOT_ON'\|'NOT_EVEN_CLOSE' }` | `200` `{ itemId, myVote, spotOnCount, notEvenCloseCount }` |
| `GET /api/capsules/:id/events` | Passcode clearance (or session) | Header `Last-Event-ID` / `?sinceVersion=` | `200` `text/event-stream` (`SYNC_SNAPSHOT`, delta `EVT#`, `15s` `: keepalive`) |

### F. Strict Public Redaction Rules (`CapsulePublicView`)
- **Wrapped Keepsake Stub (when `OPEN | SEALING | SEALED`):** `{ itemId, authorMemberId, creditedName?, type, mediaCount, createdAt }` — **ZERO** `text`, `targetName`, `mediaItems`, `key`, `url`.
- **Roster Member Stub:** `{ memberId, role, displayName, isOnline, lastSeenAt, dropCount, joinedAt }` — **ZERO** `pinHash`, `answerHash`, `answerQuestion`, `tokenHash`, `encryptedSaveToken`, `email`, `privateNoteCount`, `failed*Attempts`.
- **Private Notes:** **ZERO** existence count, recipient IDs, or events exposed publicly or via SSE at any stage.
