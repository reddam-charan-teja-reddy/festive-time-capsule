# Next-Year Festive Time Capsule — Finalized Product, Security & Architecture Specification

**Status:** Finalized Design Baseline (Pre-Implementation)  
**Target Event:** WeMakeDevs × AWS Bharat Builds Tour — Event 03: Winter Hacks (Dec 17–20, 2026; Deadline: Sun, Dec 20, 2026 Midnight IST)  
**AWS Environment:** Profile `winter-hacks` · Project ID `385723259321` · Selected Region `ap-southeast-2` (Sydney) · Plan `FREE` (~$200 credits)  
**Core Stack:** React (TypeScript + Vite + Tailwind CSS) · NestJS (TypeScript) · AWS CDK (TypeScript)

---

## 1. Core Principles & Non-Negotiables

1. **Zero Global Accounts / Zero Logins:** No sign-up wall, no Google OAuth, no cross-capsule user table, and **all emails are strictly optional**. A person can join 10 different capsules with completely separate identities and zero cross-capsule coupling.
2. **100% Non-AI:** Authentic, raw human memories only. No AI-generated summaries, captions, or prompts.
3. **True Server-Side Time-Lock:** While a capsule is `SEALED` (and `now < unlockAt`), **nobody—not even the host—can peek at contents or media**. Nothing sensitive is ever sent to the client or exposed via public S3 URLs early.
4. **Cross-Device Resilient:** Identity is coupled to the **Capsule Link + Capsule Room Code + Member PIN + Recovery Answer Phrase + Personal Save Link** (never relying solely on browser `localStorage`, so changing phones 1 year later still works).
5. **Playful, Warm, Anti-Bland UX:** Festive tactile UI (wax-sealed envelopes, snow globes, ribbon-tied gift cards, interactive jiggle/confetti animations, warm microcopy) rather than sterile `"Access Denied"` boxes.
6. **AWS Free-Plan Safe (`ap-southeast-2`):** Uses only Free-Plan-supported AWS services in `ap-southeast-2` (CloudFront, S3, Lambda Web Functions, DynamoDB, EventBridge Scheduler, Lambda, SES, KMS, CloudWatch). Explicitly avoids Paid-only or unsupported services (e.g., MediaConvert, Transcribe, End User Messaging SMS, Lambda@Edge).

---

## 2. User Personas

| Persona | Context | Primary Needs |
| :--- | :--- | :--- |
| **Host / Organizer** | Starts the capsule at a gathering (Christmas Eve, NYE, Lohri, Pongal, hostel farewell) | 15s setup, theme & customizable rules, QR + link + code sharing, extend contribution deadline if guests aren't done, trigger manual Seal early, recover Host access if phone changes. |
| **In-Room Guest** | Family/friends sitting together (including older relatives) | Join in 10s with zero passwords, see who else is in the room, set private nicknames for others, drop multiple memories freely, optional shared-device attribution (*"on behalf of Dadi"*). |
| **Remote Friend / Cousin** | Joining from another city/country/timezone | Async contribution before `sealAt`, accurate local-timezone unlock display, reliable reminder + save link. |
| **Private-Note Recipient(s)** | One person or a selected sub-group targeted by private note(s) | Guaranteed cross-device unlock next year via Personal Save Link or Name + PIN (or Answer Phrase reset), isolated from everyone else including the Host. |
| **Future Group (1 Year Later)** | Reuniting in person or on a call at `unlockAt` | Instant unseal at `unlockAt`, group watch/story mode + memory board, live prediction voting, private note corner, 1-click next-year capsule continuation. |
| **Hackathon Judge** | Testing cold in < 3 minutes (and watching < 3-min demo video) | Instant clarity on home page, 1-click **"Explore Sample Revealed Capsule"**, and **"Demo Test Mode (60s unlock)"** to verify real AWS end-to-end time-lock & auto-unlock. |

---

## 3. End-to-End User Flows

### Flow A: Capsule Creation (Host)
1. Host opens app → taps **"Start a Festive Capsule"** (no login required).
2. **Basic Details & Vibe:**
   * Capsule Title (e.g., *"Cousins' Christmas Eve 2026"*).
   * Festive Theme preset: `Christmas Hearth`, `New Year Midnight`, `Lohri Bonfire`, `Pongal Harvest`, or `Custom` (controls room colors, wax-seal artwork, celebration effects, and optional theme flavor).
3. **Two Separate Timestamps (Stored in UTC, displayed in viewer's local timezone + occasion timezone badge):**
   * **Contribution Closing Time (`sealAt`):** Optional auto-seal deadline (e.g., *"Closes tonight at 1:00 AM"*, *"Open 48 hours"*, or *"Manual Host Seal Only"*).
   * **Reveal / Unlock Time (`unlockAt`):** Future unlock timestamp (holiday presets like Christmas 2027 / NYE 2028 / Pongal 2028, custom date/time, or clearly badged **"Demo Test Mode: Unlocks in 60s"**).
4. **Customizable Room Rules & Soft Limits:**
   * Host toggles allowed contribution types (all ON by default): Voice Notes, Video Wishes, Photo Drops, Public Predictions, Private Notes.
   * Host can set an optional **Capsule Entry Passcode** (extra door lock before joining) and adjust soft per-member item limits (default 15, adjustable up to 30).
5. **Host Identity & Recovery Setup:**
   * Host enters their Display Name, **Host PIN** (4–6 digits), **Host Recovery Question & Answer Phrase**, and optional email.
6. **Instant Share Kit:**
   * Unique **Invite Link** (`/c/<slug>`), collision-free **6-character Room Code** (e.g., `482917`), **Full-Screen Scannable QR Code**, and **Host Secret Link** (for recovery on any device).

---

### Flow B: Joining, Cross-Device Recovery & Personal Aliases
1. **Entry:** User opens `/c/<slug>` (or enters the 6-char Room Code on home page + optional Capsule Entry Passcode).
2. **First-Time Spot Creation in Capsule:**
   * Enters **Display Name**, chooses a **Personal PIN** (4–6 digits), and sets a **Recovery Question & Answer Phrase**.
   * Backend creates a capsule-scoped `memberId` and issues:
     * **Personal Save Link:** `/c/<slug>?key=<256-bit-token>` (with 1-tap Copy, WhatsApp Self-Share, and `.ics` Calendar download containing the Personal Save Link).
     * **Optional Email Field:** *"Want us to email your Save Link & unlock reminder?"* (never required).
   * Convenience session stored in browser for the current party night.
3. **Changing Phones / Reclaiming 1 Year Later (Zero Coupling):**
   * **Path 1 (Personal Save Link):** Opening `?key=...` restores `memberId`, aliases, and private notes immediately.
   * **Path 2 (Reclaim via Group Link):** Tap **"Already joined? Reclaim my spot"** → select their profile from the member roster → enter **Personal PIN**.
   * **Path 3 (Forgot PIN):** Tap **"Forgot PIN?"** → enter **Recovery Answer Phrase** → verified server-side → set a new Personal PIN.
   * *(Same 3 paths apply to the Host via Host Secret Link / Host PIN / Host Answer Phrase.)*
4. **Member Presence & Viewer-Only Personal Aliases:**
   * Room displays an active **Who's Here / Contributors Roster** (live online indicator via SSE + drop count badges).
   * Any viewer can tap a member and set a **Personal Alias** (e.g., renaming `"Rohan S."` → `"Chotu"` or `"Bua Ji"`).
   * Aliases are stored per `(capsuleId, viewerMemberId, targetMemberId)` — **visible only to that viewer**, and preserved across devices when they reclaim their spot.

---

### Flow C: Dropping Memories (Flexible, Multi-Format, Spoiler-Free)
1. **Anti-Bland Wrapped Keepsakes:**
   * Other people's unsealed items appear as interactive **wax-sealed envelopes / ribbon gift stacks / snow globes** showing *who* dropped *what type* (e.g., *"Priya wrapped a 4-photo drop"*).
   * Tapping someone else's item triggers a playful jiggle animation + warm tooltip (*"Wrapped by Priya · Unwraps Dec 25, 2027"*), never revealing contents.
2. **Supported Contribution Types (No Forced Format):**
   * **Voice Note:** Live in-browser mic recording (with live timer & waveform) or audio file upload, up to **10 minutes**.
   * **Video Wish:** Live in-browser camera recording or video upload, up to **10 minutes** (direct chunked S3 Multipart Upload with progress bar).
   * **Photo Drop:** **Multiple photos allowed in a single drop** (up to 10 images per post, carousel preview + caption, optional client-side compression).
   * **Public Prediction:** Text prediction for next year + optional target person tag.
   * **Private Notes (Multiple Allowed, 1-on-1 or Sub-Group):**
     * A member can write/record **multiple separate private notes**.
     * Each private note targets either **1 specific member** OR a **multi-selected sub-group** of members (e.g., *"Hostel Trio Only"*).
     * Supports text, voice, video, or photo attachments, plus toggle: *"Also visible to me (sender) on Reveal Day"* (default ON).
   * **Shared-Device Attribution:** Any authenticated member can tag a drop *"Recorded with / for: [Name]"* (e.g., grandparents without phones).
3. **Pre-Seal Editing:** Authors can preview, edit captions, add/remove items, or delete **their own** contributions at any time while `status === 'OPEN'`.

---

### Flow D: Sealing & Host Time-Extension
1. **Automatic or Early Host Seal:**
   * If `sealAt` is set, **EventBridge Scheduler** triggers sealing automatically at `sealAt` **unless the Host extends it**.
   * The Host can also tap **"Seal Capsule Early"** whenever the group is ready.
2. **Extending Time (While `OPEN`):**
   * Host sees quick extension buttons (`+15m`, `+1h`, `+24h`, or custom timestamp) that update `sealAt` in DynamoDB, reschedule the EventBridge `seal` job, and broadcast the new countdown live to all open screens via SSE.
3. **Active-Upload Grace Protection:**
   * Before sealing, backend checks for active in-flight uploads (`STAGING` items created in the last few minutes).
   * If a guest is mid-upload on a large video, Host is warned (*"Aarav is currently uploading a video — Extend 10m or Seal with 90s grace?"*), and `SEALING` enters a brief **grace window (up to 90s)** so active uploads finish cleanly before locking to `SEALED`.
4. **Synchronized Seal Ritual:**
   * All connected clients receive the SSE `SEALING` event → 5-second countdown → vault lock animation → `status = 'SEALED'`.
   * Empty capsules (`0` committed items) cannot be sealed.
5. **Post-Seal Immutability:**
   * Once `SEALED`, **no one (including the Host)** can unseal, edit/delete items, read contents, or pull `unlockAt` earlier.

---

### Flow E: Waiting Period & Multi-Layer Reminders
1. **Waiting Screen (`SEALED`):**
   * Displays locked vault artwork, live `D:H:M:S` countdown, contributor roster + aggregate memory counts, and 1-tap **"Add Unlock Day to Calendar (`.ics`)"** + **"Copy Invite / Save Link"**.
2. **3-Layer Reminder Design:**
   * **Pre-Seal Nudge:** Host can copy a one-tap WhatsApp reminder message while `OPEN`.
   * **Calendar Lock-In (`.ics` — Always Works):** Downloaded file schedules an alert at `unlockAt` with the exact capsule URL and the user's Personal Save Link embedded in the event notes.
   * **Optional Unlock Email (EventBridge Scheduler → Worker Lambda → Amazon SES):** For guests/hosts who optionally provided an email, sends an unlock morning email containing capsule title, direct unlock URL, and their Personal Save Link / PIN reclaim instructions. *(SES Sandbox note: works immediately for verified addresses in `ap-southeast-2`; arbitrary external emails require AWS SES Production Access approval.)*

---

### Flow F: Reveal Day (1 Year Later) & Prediction Voting
1. **Zero-Delay Unseal:**
   * **EventBridge Scheduler** fires at `unlockAt` → Worker Lambda atomically flips `SEALED → UNLOCKED` and sends optional SES reminder emails.
   * **Lazy-Unseal Safety Net:** If a user hits `GET /api/capsules/:slug` and `status === 'SEALED' && Date.now() >= unlockAt`, the NestJS API atomically flips `status` to `UNLOCKED` immediately on the spot—eliminating any EventBridge second-level drift.
2. **Group Celebration Views:**
   * **Story / Watch-Together Mode:** Guided card-by-card reveal (ideal for TVs/video calls), playing voice/video wishes and revealing photos with author/credited names.
   * **Memory Board:** Filterable timeline/grid of all public drops.
3. **Prediction Arena:**
   * Live group voting on every prediction: **"Spot On!"** vs **"Not Even Close!"** (atomic per-member vote upserts in DynamoDB so each member votes once and can toggle their vote) + a **"Group Oracle"** tally board.
4. **Private Notes Corner:**
   * Returns only Private Notes where `caller.memberId` is in `recipientMemberIds` (or `senderMemberId` if `keepVisibleToSender === true`).
5. **Annual Tradition Loop:**
   * **"Seal Next Year's Capsule"** button pre-fills a fresh capsule setup for next winter.

---

### Flow G: Hackathon Judge Experience
1. **1-Click Sample Capsule:** Home page offers **"Explore a Sample Revealed Capsule"** (pre-seeded festive reunion with real voice/photo/predictions/private note + demo PIN clearly displayed so judges can test reveal & voting in 10 seconds).
2. **Live 60s Time-Lock Test Mode:** Creating a capsule with **"Demo Test Mode (Unlocks in 60s)"** executes the exact same DynamoDB + S3 + EventBridge Scheduler pipeline end-to-end in 1 minute.

---

## 4. Media Limits, Quotas & Guardrails

| Dimension | Soft Guidance (UX) | Hard Security Ceiling (Enforced Server + S3) |
| :--- | :--- | :--- |
| **Voice Note** | Up to **10 mins** (~25 MB) | **40 MB** max; allowed MIME: `audio/webm`, `audio/mp4`, `audio/mpeg`, `audio/ogg`, `audio/wav` |
| **Video Wish** | Up to **10 mins** (~150 MB) | **250 MB** max via S3 Multipart Upload (> 20 MB); allowed MIME: `video/mp4`, `video/webm`, `video/quicktime` |
| **Photos** | Up to **10 photos per drop** (client compression recommended) | **20 MB** per image, max 10 images/drop; allowed MIME: `image/jpeg`, `image/png`, `image/webp` *(explicitly blocks `image/svg+xml`)* |
| **Drops per Member** | Default **15** (Host-customizable 1–30) | Hard max **30** committed drops + separate Private Notes cap (e.g., **20**) |
| **Total Capsule Storage** | Soft warning at **1 GB** | Hard cap **2 GB** per capsule (checked atomically before minting upload URLs) |
| **Abandoned Uploads** | Progress bar + retry | Uploaded to `staging/` prefix; **S3 Lifecycle Rule** expires uncommitted objects after **24 hours** |

---

## 5. Security & Edge-Case Matrix

| Threat / Edge Case | Mitigation |
| :--- | :--- |
| **4–6 digit PIN brute force** | Per-record random salt + `scrypt` hash; server-side attempt counter per `(capsuleId, targetMemberId)` locking for **15 mins after 5 failed attempts**; IP rate limiting. |
| **Recovery Answer Phrase brute force / formatting mismatch** | Normalize (`trim + lowercase + collapse internal whitespace`) before `scrypt` hashing; **5-attempt / 15-min lockout**; rate-limited. |
| **Personal/Host Save Link token leak** | `256-bit` CSPRNG tokens (`base64url`); **only SHA-256 hash stored in DynamoDB**; never logged. |
| **Bypassing Time-Lock via S3 URLs or API** | S3 Media bucket has `BlockPublicAccess: ALL` + KMS encryption. Presigned `GET` URLs are minted **only** when `status === 'UNLOCKED' && now >= unlockAt` (with short 15-min expiry). |
| **Host cheating after sealing** | Backend rejects reducing `unlockAt` or reverting `status` once `SEALED`. |
| **Stored XSS via uploaded files** | `image/svg+xml`, `text/html`, and scripts strictly blocked from MIME allowlist; S3 responses enforce safe Content-Type; CSP headers via CloudFront. |
| **Empty capsule sealed / mid-upload cutoff** | Block sealing with `0` items; warn Host on active `STAGING` uploads + 90s `SEALING` grace window. |
| **Cross-browser audio/video codec differences** | Prefer `mp4` / `webm` browser-native recording codecs; clean fallback player + download button if a specific browser cannot decode a clip (no Paid-only MediaConvert needed). |
| **Room code exhaustion / collisions** | 6-character alphanumeric/numeric code + unique URL slug (`/c/<slug>`). |
| **EventBridge Scheduler drift or duplicate triggers** | Idempotent DynamoDB `ConditionExpression` transitions + lazy-unseal check on `GET` when `now >= unlockAt` + `ActionAfterCompletion: DELETE` on EventBridge one-shot schedules. |

---

## 6. AWS Architecture & Data Design (`ap-southeast-2`)

### AWS Services Used
* **Frontend Hosting:** **Amazon S3 (Private)** + **Amazon CloudFront (OAC)** — single origin (`/*` → React SPA, `/api/*` → NestJS backend; zero CORS headaches, CloudFront Response Headers Policy for CSP/HSTS).
* **Backend API:** **NestJS (`nodejs24.x`)** on **AWS Lambda Web Functions** — native `app.listen`, active-CPU billing, and native **Server-Sent Events (SSE)** for live room presence, drop badges, time extensions, and 5-second seal countdown. *(Note: CloudFront routes `/api/*` to the Web Function endpoint.)*
* **Database:** **Amazon DynamoDB (On-Demand)** — zero VPC overhead, `< 10ms` key/GSI access, atomic counters & conditional state locks.
* **Media Storage:** **Amazon S3 (Private + AWS KMS)** — Presigned `PUT` & Multipart Uploads to `staging/`, 24h lifecycle cleanup, time-gated Presigned `GET` URLs.
* **Time-Lock & Email Automation:** **Amazon EventBridge Scheduler** (`at()` one-shot schedules for `sealAt` & `unlockAt`, updated on Host extend) → **Worker Lambda** → **DynamoDB + Amazon SES** (optional emails).

### DynamoDB Logical Model (Single-Table Design: `FestiveCapsulesTable`)

| Entity | PK | SK | Purpose / Key Attributes |
| :--- | :--- | :--- | :--- |
| **Capsule** | `CAP#<capsuleId>` | `META` | `slug` (GSI1), `roomCode` (GSI2), `title`, `theme`, `status` (`OPEN\|SEALING\|SEALED\|UNLOCKED`), `sealAt`, `unlockAt`, `settings`, `hostPinHash`, `hostAnswerHash`, `hostTokenHash`, `hostEmail?`, `totalBytes`, `itemCount`, `sealScheduleName?`, `unlockScheduleName?` |
| **Member** | `CAP#<capsuleId>` | `MEM#<memberId>` | `displayName`, `pinHash`, `answerQuestion`, `answerHash`, `tokenHash`, `email?`, `joinedAt`, `lastSeenAt`, `dropCount`, `failedPinAttempts`, `pinLockedUntil`, `failedAnswerAttempts`, `answerLockedUntil` |
| **Viewer Alias** | `CAP#<capsuleId>` | `ALIAS#<viewerId>#<targetId>` | `aliasName` *(queried exclusively for `viewerId`)* |
| **Contribution** | `CAP#<capsuleId>` | `ITEM#<createdAt>#<itemId>` | `authorMemberId`, `creditedName?`, `type` (`VOICE\|VIDEO\|PHOTO_SET\|PREDICTION`), `status` (`STAGING\|COMMITTED`), `text?`, `targetName?`, `mediaKeys[]`, `totalBytes`, `createdAt` |
| **Private Note** | `CAP#<capsuleId>` | `NOTE#<createdAt>#<noteId>` | `senderMemberId`, `recipientMemberIds[]`, `keepVisibleToSender`, `status` (`STAGING\|COMMITTED`), `text?`, `mediaKeys[]`, `totalBytes` |
| **Vote** | `CAP#<capsuleId>` | `VOTE#<itemId>#<voterMemberId>` | `verdict` (`SPOT_ON\|NOT_EVEN_CLOSE`), `updatedAt` *(plus atomic counters on `ITEM` or computed on reveal)* |
| **Token Lookup (GSI)** | `TOK#<sha256(token)>` | `LOOKUP` | Maps `?key=<token>` → `(capsuleId, memberId \| HOST)` in O(1) without scanning. |

* **GSI1 (`SlugIndex`):** `GSI1PK = SLUG#<slug>` → resolves `/c/<slug>` to `capsuleId`.
* **GSI2 (`RoomCodeIndex`):** `GSI2PK = CODE#<roomCode>` → resolves 6-char room code to `capsuleId`.

### Core API Endpoints (`/api/*`)
* **Capsules & Host:** `POST /api/capsules` · `GET /api/capsules/resolve/:codeOrSlug` · `GET /api/capsules/:id` *(time-gated + lazy unseal)* · `POST /api/capsules/:id/host/auth` · `PATCH /api/capsules/:id/host/extend-seal` · `POST /api/capsules/:id/host/seal` · `GET /api/capsules/:id/calendar.ics` · `GET /api/capsules/:id/events` *(SSE stream)*
* **Members & Aliases:** `POST /api/capsules/:id/join` · `POST /api/capsules/:id/reclaim` · `POST /api/capsules/:id/reset-pin` · `PATCH /api/capsules/:id/me/email` · `PUT /api/capsules/:id/aliases/:targetMemberId`
* **Contributions & Private Notes:** `POST /api/capsules/:id/uploads/presign` *(single or multipart init/complete/abort)* · `POST /api/capsules/:id/items` · `PATCH /api/capsules/:id/items/:itemId` · `DELETE /api/capsules/:id/items/:itemId` · `POST /api/capsules/:id/private-notes`
* **Reveal & Voting:** `GET /api/capsules/:id/reveal` *(returns Presigned GETs + authorized Private Notes only when unlocked)* · `POST /api/capsules/:id/items/:itemId/vote`
* **Judge Demo Seed:** `GET /api/demo/sample-capsule` (or pre-seeded read-only sample capsule ID).
