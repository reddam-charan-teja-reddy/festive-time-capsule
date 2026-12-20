# 06 — Frontend, Media Capture & UX Design (`apps/web`)

---

## 1. Routes, State Architecture & Core Utilities

- **Routes (`react-router-dom`):**
  - `/` (`HomePage`): Hero, *"Start a Festive Capsule"*, 6-char Crockford Base32 Room Code bar (`toUpperCase`, whitespace strip) + **"Scan QR"** modal, 1-click **"Explore Sample Revealed Capsule"** CTA, optional dismissible `localStorage` recent-rooms chips.
  - `/create` (`CreateCapsulePage`): Multi-step or clean sectioned wizard: (1) Title + 5 Theme Presets with live preview (supports pre-fill state from *"Seal Next Year's Capsule"*), (2) `sealAt` + `unlockAt` UTC/local pickers + *"Demo Test Mode (60s)"*, (3) Contribution toggles, soft per-member cap (`1..30`), optional Entry Passcode, (4) Host Name/PIN/Answer Phrase/optional Email → lands in room with **Host Share Kit** open.
  - `/c/:slug` (`CapsuleRoomPage`): State-driven shell checking `?key=` → `POST /auth/claim-token` + `history.replaceState` strip → Entry Passcode gate (if required) → renders **`OpenRoomView`**, **`SealedVaultView`**, or **`RevealView`** based on `capsule.status`.
  - `/sample` (`SampleRevealPage`): Calls `GET /api/demo/sample-capsule`, displays clear read-only demo banner + demo PIN hint (`1234`) + client-side interactive demo state for Story/Board/Prediction Arena voting and unlocking the Sample Private Note (`1234`), with zero server writes.

- **State & Centralized Alias Resolution:**
  - `CapsuleContext` holds `{ capsule, serverOffsetMs, members[], aliases, me, items[], revealData }`.
  - `serverOffsetMs = capsule.serverNow - Date.now()` ensures countdown timers use server UTC time even if user's phone clock is wrong!
  - `resolveDisplayName(memberId)`: returns `aliases[memberId] ?? member.displayName ?? 'Guest'`. Used consistently across Roster, Wrapped Keepsakes, Host upload warnings, Story Mode, Memory Board, Prediction Arena, and Private Notes.
  - **Every mutation client request sends `X-Capsule-Client: 1`** and `credentials: 'include'` (for `cap_sess_<id>` / `cap_pass_<id>` cookies).

---

## 2. Playful, Anti-Bland UI & Key UX Flows

- **Theme System (Tailwind CSS variables per `ThemePreset`):** Warm amber/pine (`CHRISTMAS_HEARTH`), midnight gold (`NEW_YEAR_MIDNIGHT`), ember orange (`LOHRI_BONFIRE`), turmeric/terracotta (`PONGAL_HARVEST`), frost slate (`CUSTOM`). Respect `prefers-reduced-motion` on confetti, jiggle, and wax-seal animations.
- **Spoiler-Free Wrapped Keepsakes (`OPEN | SEALING | SEALED`):**
  - Other members' drops render as tactile **wax-sealed envelopes / gift stacks / snow globes** showing `resolveDisplayName(authorMemberId)` + *"4 photos"* / *"Voice wish"* + *"With / For: [creditedName]"* if set.
  - Tapping a wrapped card plays a springy CSS jiggle + playful tooltip (*"Tied with ribbon by Priya · Unwraps Dec 25, 2027"*).
- **Host Share Kit & QR:**
  - White card (`>= 16px` quiet zone) rendering SVG QR + Full-Screen expand button + oversized 6-char room code + Host Secret Link warning & WhatsApp pre-seal nudge copy.
  - **QR Scanner Modal:** `BarcodeDetector` (when supported) with lazy-loaded **`jsQR`** canvas fallback (Safari/Firefox); parses both `/c/<slug>` URLs and 6-char codes; camera-denied tip.
- **Join / Reclaim / Forgot-PIN & Post-Join Sheet:**
  - Join form -> immediately opens **"Save Your Spot"** sheet featuring Personal Save Link Copy, WhatsApp Self-Share, optional Email reminder save (if an email is added/updated later via `PATCH /me/email`, update displayed Personal Save Link cleanly from response), and **client-side `.ics` Download**.
  - Reclaim & Forgot-PIN modals share a **15-min lockout countdown timer** (disabling submit using `details.retryAfterSec` returned by API).
- **Keepsake Composer:**
  - Format tabs filtered by `capsule.settings.allowedTypes` (+ Private Note tab if `allowPrivateNotes`).
  - **Shared-Device Attribution:** *"Recorded with / for: [Name]"* field that **resets to empty** immediately after successful drop submission.
  - **Private Notes:** Multi-select member chip picker (1 person or sub-group) + *"Keep visible to me on Reveal Day"* toggle (default `true`) + optional Voice/Video/Photo attachment.
- **Reveal Day (`UNLOCKED`):**
  - 4 responsive tabs (`Story Mode`, `Memory Board`, `Prediction Arena`, `Private Notes Vault`):
    - **Story Mode:** Auto-advance pauses automatically whenever an `<audio>` or `<video>` element is playing; includes distraction-free **TV/Projector** toggle.
    - **Prediction Arena:** Optimistic *"Spot On!"* / *"Not Even Close!"* toggle with rollback on error + Group Oracle leaderboard.
    - **Private Notes Vault:** Unauthenticated visitors see *"Reclaim your spot to check if any Private Notes were sealed for you"* (revealing zero note existence).

---

## 3. Media Capture, HEIC/EXIF & 5 MB S3 Multipart Pipeline

### A. Cross-Browser 10-Min `MediaRecorder` (`apps/web/src/media/recorder.ts`)
- **Codec Priority:**
  - Video: `video/mp4;codecs=avc1,mp4a` → `video/mp4` → `video/webm;codecs=vp9,opus` → `video/webm;codecs=vp8,opus` → `video/webm`.
  - Audio: `audio/mp4` → `audio/webm;codecs=opus` → `audio/webm` → `audio/ogg;codecs=opus`.
  - Strip `;codecs=...` before calling `/uploads/presign`. Collect chunks and assemble final `Blob` on `onstop` (prevents iOS Safari partial-chunk corruption).
- **Bitrate & Resolution Guard (Prevents 1 GB OOM):**
  - `getUserMedia({ video: { width: { ideal: 1280, max: 1280 }, height: { ideal: 720, max: 720 }, frameRate: { ideal: 24, max: 30 }, facingMode }, audio: true })`.
  - `videoBitsPerSecond: 1_600_000` (~120 MB / 10 min), `audioBitsPerSecond: 64_000` (~4.8 MB / 10 min).
  - Track cumulative chunk bytes in memory: warn at `9:00` or `80%` cap; **auto-stop cleanly** at `10:00` OR `240 MB` (video) / `38 MB` (audio).
- **Interruptions & Memory Cleanup:**
  - Acquire `navigator.wakeLock?.request('screen')` during recording & uploading.
  - Listen to `MediaStreamTrack.onended` & `visibilitychange`: if interrupted by phone call/sleep, finalize available chunks into a **playable draft** instead of losing the recording.
  - Call `URL.revokeObjectURL()` on unmount/discard.
- **Playback Fallback:** On `<video>`/`<audio>` `onError` (`MEDIA_ERR_SRC_NOT_SUPPORTED` / `MEDIA_ERR_DECODE`), display *"Tap to download & play in your device player"* using the Presigned `GET` URL.

### B. Client Image Compression (`apps/web/src/media/imageProcessor.ts`)
- Detect `.heic` / `.heif` (by MIME/extension/magic bytes) → lazy-load `heic2any` (or display immediate friendly fallback if unsupported) before JPEG conversion.
- Load via `createImageBitmap(file, { imageOrientation: 'from-image' })` so portrait EXIF rotation is preserved; resize longest edge `<= 2048px`, encode WebP/JPEG (`quality: 0.85`), reject if still `> 20 MB`.
- Process max **2 images concurrently** to prevent mobile Safari memory crashes on 10-photo drops.

### C. Multipart Uploader (`apps/web/src/api/uploader.ts`)
- Files `<= 20 MB`: single `XHR PUT` to `putUrl` with progress listener.
- Files `> 20 MB`: `5 MB` slices (`partNumber = 1..N`), max **2–3 concurrent `XHR PUT`s**, exponential backoff retries (`1s, 2s, 4s, 8s`), `offline`/`online` pause-resume queue.
- Read `xhr.getResponseHeader('ETag')` on every part (fail fast with clear error if missing).
- Show stage indicator (*"Preparing..." → "Uploading part X/Y..." → "Wrapping keepsake..."*), register `beforeunload` warning while `isUploading`, and on Cancel abort all active XHRs + call `POST /uploads/:uploadId/abort`.

---

## 4. Client-Side `.ics`, SSE Sync & Mobile WebViews

- **Client-Side `.ics` Builder (`apps/web/src/media/ics.ts`):**
  - Generates RFC 5545 `.ics` in memory using `UTC YYYYMMDDTHHMMSSZ`, `\r\n` CRLF, 75-octet line folding, escaped `\n , ; \`, `VALARM (-PT15M)`, and embeds the user's Personal Save Link in `DESCRIPTION` (zero `?key=` sent in server URLs!).
- **SSE Client (`apps/web/src/api/sse.ts`):**
  - Uses `EventSource('/api/capsules/' + id + '/events', { withCredentials: true })`.
  - Debounces `onerror` banner by `3s`; on reconnect or `visibilitychange === 'visible'`, fetches `GET /api/capsules/:id` to reconcile missed events; falls back to `12s` polling after 3 consecutive SSE drops.
  - Client runs a lightweight `15s` timer checking `lastSeenAt` (`now - lastSeenAt < 45_000`) so member online dots automatically expire offline without requiring server offline-disconnect events.
- **In-App WebView Warning:** Detects `WhatsApp|Instagram|FBAN|FBAV` user-agents and shows a dismissible banner advising *"Open in Safari / Chrome for mic/camera recording and calendar saves"*.
- **Mobile Accessibility:** Bottom-40% primary action dock, `>= 44×44px` hit areas, modal focus traps, `aria-live="polite"` timers/upload progress, `inputMode="numeric"` for PIN inputs.
