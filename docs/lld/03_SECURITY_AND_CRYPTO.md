# 03 — Security, Cryptography & Abuse Hardening

---

## 1. Cryptographic Primitives (100% Node Built-In `node:crypto`, Zero Native Addons)

| Secret / Credential | Normalization | Algorithm & Storage | Verification |
| :--- | :--- | :--- | :--- |
| **Host / Member PIN** (`4–6` digits) | Trim (`^\d{4,6}$`) | `16-byte` CSPRNG salt + `crypto.scrypt(pin, salt, 64, { N: 16384, r: 8, p: 1 })` → stored as `scrypt$16384$8$1$<saltHex>$<hashHex>` | `crypto.timingSafeEqual` |
| **Recovery Answer Phrase** | `str.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ')` (`len >= 3`) | `16-byte` CSPRNG salt + `scrypt` (`N: 16384, r: 8, p: 1, keylen: 64`) | `crypto.timingSafeEqual` |
| **Capsule Entry Passcode** | `str.normalize('NFKC').trim()` (`4..64` chars) | `16-byte` CSPRNG salt + `scrypt` (`N: 16384, r: 8, p: 1, keylen: 64`) | `crypto.timingSafeEqual` |
| **Personal / Host Save Token** | — | `crypto.randomBytes(32).toString('base64url')` (43 chars, 256-bit). Store **only `SHA-256(token)`** in `TOK#<sha256>` & `MEM#.tokenHash`. | SHA-256 lookup in `TOK#` |
| **Email Recovery Token** *(only if `email` set)* | — | Encrypt raw save token using single-Region **AWS KMS CMK** (`EncryptionContext: { capsuleId, memberId }`) → `MEM#.encryptedSaveToken` | KMS `Decrypt` inside Worker Lambda only at `unlockAt` |
| **Session Cookie Signing** | — | `HMAC-SHA256` (`JWT` / compact payload) using server `SESSION_SIGNING_SECRET` stored in **AWS Secrets Manager / SSM Parameter** (fetched & cached at cold start, **never** plaintext in CFN/Lambda env vars!) | `timingSafeEqual` + `capsuleId` path binding |

> **Why `N = 16384`?** Consumes ~16 MB per concurrent `scrypt` call, protecting Lambda Web Function's 2 GB environment from memory exhaustion during concurrent logins while remaining strong against offline cracking alongside 5-attempt server lockouts.

---

## 2. Session Transport, CSRF & Token Leakage Controls

- **Capsule-Scoped Cookies (Prevents Multi-Tab Clobbering, XSS & CloudFront Header Stripping):**
  - Cookie name: `cap_sess_<capsuleId>` (Host & Member session, `Path=/api/capsules/<capsuleId>`) and `cap_pass_<capsuleId>` (Entry Passcode clearance, `Path=/api/capsules` so both `/api/capsules/resolve/:codeOrSlug` and `/api/capsules/:id/*` receive clearance).
  - Attributes: `HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` (30 days; re-claimable anytime via Save Link or PIN).
  - **Why Cookies > `Authorization` Header / `localStorage`:** CloudFront `Managed-CachingDisabled` strips `Authorization` on `GET` requests, and browser `EventSource` SSE cannot attach custom headers—whereas same-origin `HttpOnly` cookies work natively on SSE, `GET`, and `POST`, and cannot be read by XSS.
- **CSRF Protection on All Mutations (`POST`/`PATCH`/`DELETE`/`PUT`):**
  - Require custom header `X-Capsule-Client: 1` on all non-public mutations + validate `Origin` / `Referer` matches configured CloudFront origin (or `localhost:5173` in dev).
- **URL Token Stripping (`?key=`):**
  - Frontend reads `?key=` into memory on mount, immediately executes `window.history.replaceState(null, '', '/c/' + slug)`, and sends `{ token }` in the `POST /api/auth/claim-token` JSON body.
  - **Redaction Interceptor / Logger:** Redact `token`, `key`, `pin`, `newPin`, `answerPhrase`, `entryPasscode`, `Cookie`, and `Set-Cookie` from all NestJS logs and CloudWatch output.

---

## 3. Brute-Force Lockouts & Distributed IP Rate Limiting

1. **Atomic Target Lockouts (`MEM#` for Member & Host, `RL#PASS#` for Entry Passcode):**
   - Before checking secret: if `lockedUntil > now`, immediately return `429` (`PIN_LOCKED` / `ANSWER_LOCKED` / `PASSCODE_LOCKED` + `retryAfterSec`).
   - On failure: atomically `Update ... SET failedAttempts = if_not_exists(failedAttempts, 0) + 1`, and if `>= 5`, set `lockedUntil = now + 900_000` (15 min) via conditional update.
   - On success (or PIN reset via Answer Phrase): reset `failedAttempts = 0, lockedUntil = 0`.
2. **Distributed DynamoDB IP Rate Limiter (`RL#<scope>#<ipHash>`):**
   - When CloudFront is enabled (`ENABLE_CLOUDFRONT=true`), derive client IP from CloudFront-injected `CloudFront-Viewer-Address` (stripped of port). When served directly behind Lambda Web Function (`ApplicationManaged`, `TRUST_XFF_RIGHTMOST=true`), derive client IP from the rightmost proxy-appended `X-Forwarded-For` entry, falling back to `req.socket.remoteAddress` locally (never trust spoofed `X-Forwarded-For` when `TRUST_XFF_RIGHTMOST !== 'true'`). Hash IP with server pepper before storing in `RL#` (`ttl: windowEnd + 3600s`).
   - **Buckets:**
     - `resolve/:codeOrSlug`: `30 req / min` per IP (blocks room-code enumeration).
     - `verify-passcode` / `reclaim` / `reset-pin` / `host/auth`: `15 req / min` per IP (prevents distributed PIN spraying across all roster members).
     - `POST /capsules`: `5 capsules / hour` per IP (prevents credit/SES abuse).
     - `uploads/presign`: `20 req / min` per IP.
     - `GET /events` (SSE): max `10` concurrent active streams per IP (soft in-process + bucket guard).

---

## 4. Access Control & Privacy Matrix

| Resource / Action | Unauth Visitor | Passcode-Cleared Visitor | `MEMBER` Session | `HOST` Session |
| :--- | :--- | :--- | :--- | :--- |
| `resolve/:codeOrSlug` | Allow (minimal metadata) | Allow | Allow | Allow |
| `GET /capsules/:id` (meta + roster + wrapped stubs) | Deny if passcode set | Allow (redacted) | Allow (redacted) | Allow (redacted) |
| `POST /join` (`OPEN` only) | Deny if passcode set | Allow | — | — |
| `PUT/DELETE /aliases/:targetId` | Deny | Deny | Allow (`viewerId === caller`) | Allow (`viewerId === caller`) |
| `POST /uploads/presign`, `POST /items`, `POST /private-notes` | Deny | Deny | Allow (`OPEN` / valid grace) | Allow (`OPEN` / valid grace) |
| `PATCH/DELETE /items/:id` & `/private-notes/:id` | Deny | Deny | Author/Sender only (`OPEN`) | Author/Sender (`OPEN`); Moderation Delete (`UNLOCKED` items only) |
| `GET /me` author media preview URLs | Deny | Deny | Author only & `OPEN` only | Author only & `OPEN` only |
| `PATCH /host/extend-seal`, `POST /host/seal` | Deny | Deny | Deny (`403`) | Allow (`OPEN` only) |
| `GET /reveal` public items & Presigned `GET` | Deny | Allow (`UNLOCKED` only) | Allow (`UNLOCKED` only) | Allow (`UNLOCKED` only) |
| `GET /reveal` Private Notes | Deny | Deny (0 notes, zero hint) | **Only** where `caller ∈ recipientMemberIds` OR (`caller === senderMemberId && keepVisibleToSender`) | **Same as Member — zero Host override!** |
| `POST /items/:id/vote` | Deny | Deny | Allow (`UNLOCKED` & `PREDICTION`) | Allow (`UNLOCKED` & `PREDICTION`) |

---

## 5. Media Upload & S3 Anti-Bypass Pipeline

1. **Server-Generated Keys Only:** `staging/<capsuleId>/<memberId>/<uploadId>/<uuid>.<ext>` (client filenames ignored).
2. **Single `PUT` (`<= 20 MB`):** Presigned `PutObjectCommand` signs `ContentLength` and `ContentType` directly; S3 rejects mismatched sizes/types with `403`.
3. **Multipart (`> 20 MB` to `250 MB`):** Client receives only `UploadPart` presigned URLs (`partSize = 5 MB`, `partNumber <= 50`). Backend owns `CompleteMultipartUpload` — runs `ListParts` first to verify cumulative part bytes `<= 250 MB`, completes upload, then runs `HeadObject`.
4. **Commit Magic-Byte Gate & Key Promotion:**
   - Before writing DynamoDB `ITEM#`/`NOTE#`, backend fetches bytes `0..4095` of every staged object and checks magic bytes against `ALLOWED_MIME_BY_KIND` (`image/svg+xml` / `text/html` immediately deleted + `400 MAGIC_BYTE_MISMATCH`).
   - Backend copies verified object via `CopyObject` from `staging/...` → `media/<capsuleId>/<itemId|noteId>/<uuid>.<ext>` (setting verified `ContentType`, SSE-KMS inherited from bucket), then deletes `staging/` key.
5. **Time-Gated Presigned `GET`:** Minted exclusively for `media/` keys with `ExpiresIn: 900`, `ResponseContentType: item.mimeType`, and `ResponseContentDisposition: inline` (never raw S3 bucket links).

---

## 6. Security Response Headers & PII Protection

- **Response Headers (`helmet` in `app.module.ts` when `NODE_ENV === 'production'` or `SERVE_STATIC_SPA === 'true'`, plus CloudFront `ResponseHeadersPolicy` when `ENABLE_CLOUDFRONT=true`):**
  - `Strict-Transport-Security`: `max-age=31536000; includeSubDomains; preload`
  - `X-Content-Type-Options`: `nosniff`
  - `X-Frame-Options`: `DENY`
  - `Referrer-Policy`: `no-referrer`
  - `Content-Security-Policy`:
    `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; img-src 'self' data: blob: https://<mediaBucket>.s3.ap-southeast-2.amazonaws.com; media-src 'self' blob: https://<mediaBucket>.s3.ap-southeast-2.amazonaws.com; connect-src 'self' https://<mediaBucket>.s3.ap-southeast-2.amazonaws.com; object-src 'none'; frame-ancestors 'none'; base-uri 'self'`
- **PII Isolation:** `email` and `hostEmail` are write-only from API perspective (only `hasEmail: boolean` is ever returned to `/me`). Shared-device attribution (`creditedName`) always displays alongside authenticated `authorMemberId` display name (`"Shared by Aarav for Dadi"`).
