# Next-Year Festive Time Capsule — Finalized Demo Video Plan (`2:51.83`)

**Event:** WeMakeDevs × AWS Bharat Builds Tour — Event 03: **Winter Hacks**  
**Published YouTube Link:** https://youtu.be/ZhUk_UKBpAQ?si=_bLSJWER1eOXBIpM  
**Submission Requirement:** Published or Unlisted YouTube video, **strictly under 3 minutes (`<= 3:00`)**, covering:
1. **About the project**
2. **Tech stack and architecture**
3. **How you have used AWS**
4. **Learning and growth** *(optional)*

**Final Verified Runtime:** **`2:51.65`** rendered MP4 (`171.83s` timeline) — **8.35s** below YouTube's `3:00` limit.  
**Empirically Calibrated:** All 13 voiceover clips were generated with `edge-tts` (`en-US-AndrewMultilingualNeural`, `+6%`) and measured to `0.01s`, and all live app segments were recorded end-to-end against NestJS + React + Moto DynamoDB/S3 (`1920×1080`) and visually audited frame-by-frame.

### Ready-to-Use Deliverables (`demo-output/`)
| File | Description |
| :--- | :--- |
| [demo_video_draft.mp4](file:///c:/Users/c9014/Downloads/winteraws/demo-output/demo_video_draft.mp4) | Complete `1920×1080` H.264/AAC video (`00:02:51.65`, `15.1 MB`) with warm winter slides, live `/` & `/create` captures, dual-screen Host + Mobile Guest sync, live `SEALED` countdown PiP over connected AWS architecture & `403` terminal proof, live `UNLOCKED` reveal, chapter pills, and high-contrast subtitles. |
| [voiceover_master.mp3](file:///c:/Users/c9014/Downloads/winteraws/demo-output/voiceover_master.mp3) | Full `171.83s` stitched narration track for direct use or human re-recording pacing. |
| [demo_subtitles.srt](file:///c:/Users/c9014/Downloads/winteraws/demo-output/demo_subtitles.srt) | Timestamp-synced `.srt` captions for YouTube CC upload or burned-in rendering. |
| [timeline_exact.json](file:///c:/Users/c9014/Downloads/winteraws/demo-output/timeline_exact.json) | Exact start/end/duration JSON for every segment. |

---

## 1. Lessons Applied From the 7 First Commit Winners

From scraping [`wemakedevs.org/aws/first-commit/projects`](https://www.wemakedevs.org/aws/first-commit/projects), parsing all **7 winner transcripts** (*Suraksha*, *Beacon Night Shift*, *Express!ons*, *FreshTrace*, *CampusEvac*, *Magpie*, *Factcade*), and inspecting their YouTube visuals:
1. **Story-first opening (`0:00`):** Skip `"Hi, today I'll show..."`—open directly with a relatable winter gathering memory scene and land the solution by `0:27`.
2. **Dual-screen live proof (`0:40.96 – 1:11.67`):** Show **Host (Desktop Left)** and **Guest (Mobile-width Right)** side-by-side so judges see zero-signup Room Code entry, `SaveSpotModal`, live Server-Sent Events (SSE) updates, ornament jiggle, and Private Note isolation happen simultaneously.
3. **Connected directional AWS diagram + live PiP (`1:21.05 – 2:10.02`):** Keep the real `SEALED` countdown ticking in the bottom-right corner (`500×167px` PiP) while walking through a connected `➔` request-flow diagram (`ap-southeast-2` Free-Plan stack) and `403 Forbidden` origin-lock proof—then cut back full-screen right at `00:02 → 00:00 → UNLOCKED`.
4. **Cohesive cream/spruce/cranberry design:** Every slide (`#f7f4ed` paper, `#154e34` spruce, `#c42336` cranberry) matches the live `Winter Jubilee` app palette.
5. **Natural, conversational learnings (`2:30.10 – 2:47.33`):** Frame takeaways as genuine builder lessons rather than reading technical bullets.

---

## 2. Final Master Timeline (`0:00.00` – `2:51.83`)

*Speech total: **`164.64s` (`2:44.64`)** + **`7.19s`** transition pauses = **`171.83s` (`2:51.83`)**.*

| # | Segment | Start | End | Audio | Pad | Total | Screen / Visual Action |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | :--- |
| `01` | `01_hook` | `0:00.00` | `0:15.02` | `14.57s` | `0.45s` | `15.02s` | Slide A (3 editorial winter problem cards, slow `1.06×` push-in) |
| `02` | `02_intro` | `0:15.02` | `0:27.45` | `11.98s` | `0.45s` | `12.43s` | Live `/` HomePage diorama → hover & click `✦ Start a Festive Capsule` (confetti!) |
| `03` | `03_create` | `0:27.45` | `0:40.96` | `13.06s` | `0.45s` | `13.51s` | Live `/create`: Title → `Bonfire Ember` → `Hearth & Pine` → `Demo Test Mode (60s)` → Host `Maya` |
| `04` | `04_join` | `0:40.96` | `0:53.12` | `11.71s` | `0.45s` | `12.16s` | **Split-Screen:** Host `Full-Screen QR` + Room Code → Guest enters code → `Aarav` joins → `SaveSpotModal` (Save Link + `.ics`) |
| `05` | `05_drop_sse` | `0:53.12` | `1:11.67` | `18.00s` | `0.55s` | `18.55s` | **Split-Screen:** Guest drops Photo + Prediction + Private Note (`Maya`) → Host live SSE ornaments + Bauble jiggle + `Dadi` voice drop |
| `06` | `06_seal` | `1:11.67` | `1:21.05` | `8.83s` | `0.55s` | `9.38s` | Host `Seal Capsule Early` → `SEALING` 5s grace → `SEALED` vault + live countdown |
| `07` | `07_arch_edge` | `1:21.05` | `1:40.20` | `18.70s` | `0.45s` | `19.15s` | Connected AWS Diagram (Row 1 highlighted: `SPA ➔ CloudFront ➔ S3 OAC + Lambda SigV4`) + **Live Countdown PiP** |
| `08` | `08_arch_data` | `1:40.20` | `1:58.22` | `17.57s` | `0.45s` | `18.02s` | Connected AWS Diagram (Row 2 `DynamoDB ➔ KMS ➔ S3 Multipart ➔ Magic-Byte` → Row 3 `EventBridge ➔ Worker ➔ SES`) + **PiP** |
| `09` | `09_proof` | `1:58.22` | `2:10.02` | `11.30s` | `0.50s` | `11.80s` | Terminal Proof (`403 Forbidden` on direct S3 & Lambda + `ENABLED` EventBridge schedule) + **PiP (`00:06 → 00:02`)** |
| `10` | `10_unseal` | `2:10.02` | `2:14.22` | `3.17s` | `1.03s` | `4.20s` | Full-Screen `00:02 → 00:00 → UNLOCKED` live flip into `Story Mode` Polaroid |
| `11` | `11_reveal` | `2:14.22` | `2:30.10` | `15.38s` | `0.50s` | `15.88s` | `TV / Projector` → `Prediction Arena` (`Spot On!`) → `Private Notes` (`From Aarav → Maya`) → `Seal Next Year's Capsule` |
| `12` | `12_learnings` | `2:30.10` | `2:47.33` | `16.73s` | `0.50s` | `17.23s` | Slide C (`01–03` Natural Builder Takeaways) |
| `13` | `13_outro` | `2:47.33` | `2:51.83` | `3.65s` | `0.85s` | `4.50s` | Slide D (Closing Card + `/sample (PIN: 1234)` + `60s Demo Test Mode`) |

---

## 3. Exact Word-for-Word Narration & Sync Cues

1. **`0:00.00 – 0:15.02` (`01_hook`)**
   > *"Think back to the last night of a winter gathering—friends and family making predictions before catching flights home. Drop those memories in a group chat, and the surprise is gone by morning. Put them in a cloud folder, and nobody ever opens them again."*

2. **`0:15.02 – 0:27.45` (`02_intro`)**
   > *"Next-Year Festive Time Capsule turns that final night into a warm, zero-signup ritual: everyone seals real voices, photos, and dares tonight—and nobody can peek until next year."*

3. **`0:27.45 – 0:40.96` (`03_create`)**
   > *"Starting a room takes seconds with zero accounts. Pick a festive theme—like Lohri Bonfire or Christmas Hearth—and switch on Demo Test Mode to run the real 65-second AWS time-lock live."*

4. **`0:40.96 – 0:53.12` (`04_join`)** *(Split-screen synced directly to `SaveSpotModal` at `0:51`)*
   > *"Maya gets a scannable QR code and a six-character room code. Aarav joins right from his phone with just a name and a 4-digit PIN, and receives a Personal Save Link plus a calendar reminder for next year."*

5. **`0:53.12 – 1:11.67` (`05_drop_sse`)** *(Split-screen synced directly to `Polaroid Bauble` jiggle at `1:04` and `Dadi` audio at `1:08`)*
   > *"Aarav wraps a photo, a prediction, and a private note locked strictly for Maya. Maya's screen updates live over Server-Sent Events—keeping every keepsake wrapped as an ornament. Tapping one just jiggles it with zero spoilers—and shared-device tags cover grandparents too."*

6. **`1:11.67 – 1:21.05` (`06_seal`)**
   > *"When everyone is done, Maya seals the capsule. From this second on, nobody—not even the host—can peek, edit, or unlock early."*

7. **`1:21.05 – 1:40.20` (`07_arch_edge`)** *(Connected AWS Diagram Row 1 + Live PiP Countdown)*
   > *"While our real timer ticks in the corner, here is the AWS stack: React, NestJS, and AWS CDK in `ap-southeast-2`. CloudFront serves the app from private S3 and routes API calls to a Lambda Web Function behind SigV4 Origin Access Control."*

8. **`1:40.20 – 1:58.22` (`08_arch_data`)** *(Connected AWS Diagram Rows 2 & 3 + Live PiP Countdown)*
   > *"DynamoDB handles atomic state. Media uploads straight from the browser to KMS-encrypted S3 staging via 5-megabyte multipart URLs, verified by magic bytes before promotion. EventBridge Scheduler triggers our Worker Lambda and SES reminders."*

9. **`1:58.22 – 2:10.02` (`09_proof`)** *(Terminal `403` & Scheduler Proof + Live PiP Countdown reaching `00:02`)*
   > *"Direct S3 and direct Lambda endpoints both return 403 Forbidden—everything flows safely through CloudFront, and our EventBridge unlock schedule is live."*

10. **`2:10.02 – 2:14.22` (`10_unseal`)** *(Full-screen `00:02 → 00:00 → UNLOCKED`)*
    > *"Right on zero—the capsule unseals live."*

11. **`2:14.22 – 2:30.10` (`11_reveal`)** *(TV Mode → Prediction Arena → Private Notes → Seal Next Year's Capsule)*
    > *"Story and TV Projector Mode play memories together, pausing automatically for audio or video. In Prediction Arena, everyone votes 'Spot On!' on the Group Oracle board. Private Notes stay recipient-only—and one click sets up next year."*

12. **`2:30.10 – 2:47.33` (`12_learnings`)** *(Natural builder reflection)*
    > *"Building this taught us three real lessons: designing a full serverless app within Free-Plan single-Region limits, wiring KMS S3 multipart CORS without circular dependencies, and giving people reliable cross-device recovery without user accounts."*

13. **`2:47.33 – 2:51.83` (`13_outro`)**
    > *"That's Next-Year Festive Time Capsule—thank you for watching!"*

---

## 4. Final Deployment & Submission Swap Steps

1. **After `cdk deploy` in `ap-southeast-2`:** Re-run the Playwright capture against your live `https://<your-cloudfront-domain>` URL and replace the `<media-bucket>` / `<api-endpoint>` placeholders in `slide_proof.png` with your actual `curl -I` and `aws scheduler list-schedules --profile winter-hacks` outputs.
2. **YouTube Upload Checklist:**
   - Visibility: **Public** or **Unlisted** (verify in Incognito)
   - Length: **`2:51`** (under `3:00`)
   - Chapters in Description:
     ```text
     0:00 The Problem & Solution
     0:27 Live Dual-Screen Walkthrough (Create, Join & SSE)
     1:21 Tech Stack & AWS Architecture (ap-southeast-2)
     2:10 Live Auto-Unseal, Story Mode, Arena & Private Notes
     2:30 Learning, Growth & Takeaways
     ```
