# Tasks: In-App AI Interview

Phased so each phase is independently testable. Requirement refs in `(§n.n)`.

## Phase 0 — Provider verification & config (blocks defaults)
- [ ] Verify the Gemini 3 Flash model slug on OpenRouter and confirm chat-completions works through `groqClient` (§6.1, §6.4).
- [ ] Verify Sarvam streaming **TTS** (`wss://api.sarvam.ai/text-to-speech/ws`, header `api-subscription-key`, model/speaker `bulbul:v2`/`anushka`, `en-IN`, `linear16` PCM out) and confirm mid-stream cancel for barge-in (§6.3, §6.4).
- [ ] Verify Sarvam streaming **STT** (`wss://api.sarvam.ai/speech-to-text/ws`, model `saarika:v2.5`, 16 kHz PCM16 in); capture the exact `data`/`events` (`START_SPEECH`/`END_SPEECH`) schemas; confirm whether a Node SDK exists or use the raw WS (§6.2, §6.4).
- [ ] Put `SARVAM_API_KEY` in the backend `.env` (gitignored); add all interview env vars from design.md §Configuration to `.env.example` (values redacted) and document them in `RUN_GUIDE.md` (§6.5).

## Phase 1 — Schema & scheduling (in-app link, no external platform)
- [ ] `models/sequelize/interview.js`: add `roomToken` (unique) + `roomExpiresAt`; add `'SkillMatrix AI'` enum value as default (§1.1, §1.3, §5.3).
- [ ] `controllers/interviewController.js` `schedule`/`ensureBySession`: set platform `'SkillMatrix AI'`, mint `roomToken`+`roomExpiresAt`, build room link (§1.1–1.4).
- [ ] `routes/interviewRoutes.js`: add public `GET /interviews/room/:roomToken`; controller `validateRoom` mirroring `validateScheduledAssessment` with states valid/not-yet-active/expired/completed/cancelled + `scheduled→active` transition (§2.1, §2.2).
- [ ] `services/interviewService.js` + `services/interviewEmailService.js`: replace Meet/Teams/Zoom calendar-link email with a single "Join your AI interview" room-link email; delete the `switch(platform)` calendar logic (§1.2, §5.3).
- [ ] Manual test: schedule with `aiBot=true` → candidate receives room link → validation endpoint returns correct states.

## Phase 2 — Remove external-meeting integration
- [ ] Delete `models/sequelize/orgMeetingCredential.js` + its registration in `models/sequelize/index.js` (§5.1).
- [ ] Remove the `OrgMeetingCredentials` table from `scripts/sync-interview-bot-tables.js` and any Azure/Graph consent route/controller/env (§5.1).
- [ ] `models/sequelize/interviewBotSession.js`: `botMode` default `live-adaptive`; repurpose/rename `callId`→`socketSessionId`, `meetingSessionId`→`sttSessionId`; drop "Teams-only" comment (§5.2).
- [ ] Grep for `Graph|Azure|teams|meetingLink|microsoft` in backend and remove now-dead meeting-join code; confirm no Graph/Azure/Zoom/Meet SDK deps remain (§5.4).

## Phase 3 — Backend real-time services
- [ ] `services/sarvamSttService.js`: Sarvam streaming-STT WebSocket wrapper (open session, append 16 kHz PCM16 base64 frames, emit `data` transcript deltas + `START_SPEECH`/`END_SPEECH` VAD callbacks) (§3.1, §3.4).
- [ ] `services/sarvamTtsService.js`: Sarvam Bulbul streaming-TTS WebSocket client (config message + `{"type":"text",...}` → PCM frames) with an abort/close handle for barge-in (§3.2, §3.3, §6.3).
- [ ] `services/interviewOrchestrator.js`: per-session state machine — greet → ask/listen loop with barge-in → conclude; persists `InterviewTurn` + `InterviewBotSession.sessionState` each turn; enforces max-question cap (§3.5, §3.6, §4.1, §4.2).
- [ ] Wire the adaptive engine call (HTTP → `skillmatrix-apis /interview/next-question`) and async per-turn evaluation (`/interview/evaluate-turn`) (§3.5, §4.1).

## Phase 4 — Socket transport
- [ ] `sockets/interviewSocket.js`: register handlers on existing `io`; `interview:join` (validates active `roomToken`, refuses audio otherwise), `interview:audio`, `interview:barge-in`, `interview:leave` ↔ `interview:bot-audio`, `interview:caption`, `interview:state`, `interview:question`, `interview:ended` (§3.1–3.3).
- [ ] Call `registerInterviewSocket(io)` from `server.js` after `io` creation.

## Phase 5 — Candidate interview room (frontend)
- [ ] `components/Interview/InterviewRoom.jsx`: token validate → pre-flight (mic + consent, reuse `InterviewPlatform.jsx` steps 1–3) → live room (§2.3).
- [ ] Mic capture via `AudioWorklet` → PCM16 → `interview:audio`; bot audio playback via Web Audio, interruptible on barge-in/listening (§3.2, §3.3).
- [ ] Live captions + current question + transcript rail + "End interview" (§3.2).
- [ ] `App.jsx`: route `/interview/:roomToken` → `InterviewRoom` (keep `InterviewPlatform` for the separate recorder use-case).

## Phase 6 — Completion, persistence & reporting
- [ ] On conclude: call `interviewSummarize`; store `fullTranscript`, `feedbackSummary`, `rating`; set status `completed` (§4.3).
- [ ] Verify HR review UI renders `InterviewTurn` rows + summary (reuse voiceAnswer report layer); add an interview tab/section if missing (§4.4).
- [ ] End-to-end test: schedule → open link → full spoken interview with a barge-in → transcript + summary visible to HR.

## Phase 7 — Hardening
- [ ] Latency check against the design budget (< ~1.2s end-of-answer → first bot audio); add LLM token-streaming→TTS only if needed.
- [ ] Reconnect handling (socket drop mid-interview) using `InterviewBotSession.sessionState`.
- [ ] Rate-limit + single-use enforcement on room tokens; echo suppression so bot audio isn't self-transcribed.
- [ ] Failure paths: STT/TTS/LLM provider error → graceful "we hit a problem" + session `failed`, no half-written turns.

---

### Estimated shape
Phases 1–2 are small (schema + deletions + email). Phases 3–5 are the bulk (the realtime pipeline + room UI). Phase 0 must happen first — the three provider slugs and the exact OpenAI Realtime event names are load-bearing and should be confirmed live, not assumed.
