# Design: In-App AI Interview

## Overview

A cascaded (composed) real-time voice pipeline hosted inside SkillMatrix. The Express backend already runs a **socket.io** server (`server.js:59-60`) and owns the Sequelize models — so it becomes the **interview orchestrator**. It bridges three streams per live session:

- **candidate mic → Sarvam streaming STT** (WebSocket; streaming partial transcripts + built-in VAD),
- **transcript → Gemini 3 Flash** (adaptive next question, via the existing `skillmatrix-apis` engine over HTTP),
- **question text → Sarvam Bulbul streaming TTS** (WebSocket; streamed PCM) **→ candidate speakers**.

The voice layer (STT + TTS) is a **single provider, Sarvam**, over two WebSocket connections sharing one `api-subscription-key`. Only the "brain" is separate (Gemini via OpenRouter). Sarvam STT emits `START_SPEECH` / `END_SPEECH` VAD events that the orchestrator uses directly for turn-taking and barge-in — no separate VAD component is needed.

---

## Architecture

```
                       SkillMatrix Web App (candidate)  /interview/:roomToken
                          │  mic audio (PCM16 frames)         ▲ bot audio (PCM/MP3 frames)
                          │  + control events                 │ + live-caption events
                          ▼ socket.io                         │
        ┌─────────────────────────────────────────────────────────────────┐
        │  Express backend — Interview Orchestrator (per socket session)   │
        │                                                                  │
        │   InterviewBotSession (status, sessionState)                     │
        │      │                                                           │
        │      ├──► Sarvam STT WS (wss://api.sarvam.ai/speech-to-text/ws,  │
        │      │        model saarika:v2.5, header api-subscription-key)   │
        │      │     ◄── data{transcript,language_code}; events{START/END_SPEECH}
        │      │                                                           │
        │      ├──► skillmatrix-apis  POST /interview/next-question ───► Gemini 3 Flash (OpenRouter)
        │      │     ◄── { question, isFollowUp, shouldConclude }          │
        │      │                                                           │
        │      ├──► Sarvam TTS WS (wss://api.sarvam.ai/text-to-speech/ws) ──► bot audio (PCM) frames
        │      │                                                           │
        │      └──► persist InterviewTurn (+ audio to storageService)      │
        │              on conclude ─► skillmatrix-apis /interview/summarize │
        └─────────────────────────────────────────────────────────────────┘
```

### Turn loop (with barge-in)

```
greet()  ─► TTS closing/greeting audio ─► client plays
  loop:
    ask(question)          ─► Sarvam TTS stream ─► client plays  (bot speaking)
      on START_SPEECH while bot speaking  ─► CANCEL TTS stream + emit "stop-playback"  (barge-in)
    listen()               ─► candidate audio ─► Sarvam STT ─► partial captions ─► client
      on END_SPEECH / final transcript    ─► answer = final transcript
    persist InterviewTurn(question, answer, audioPath)
    next = generateNextQuestion(jd, resume, turnHistory, lastAnswer=answer)
    if next.shouldConclude ─► say(next.question) ; break
  summarize() ─► store on Interview ; session.status = completed
```

Because each question is short (1–2 sentences), the LLM call is not token-streamed into TTS; the orchestrator fetches the full question (Gemini Flash, a few hundred ms) then streams TTS. This keeps first-audio latency ~1s without a token-level LLM→TTS bridge. Streaming can be added later if needed.

---

## Component changes

### New — `backendskillmatrix/services/interviewOrchestrator.js`

Per-session state machine. Responsibilities:
- open/close the OpenAI Realtime transcription socket; translate its events (`conversation.item.input_audio_transcription.delta/completed`, `input_audio_buffer.speech_started/stopped`) into orchestrator events;
- call the adaptive engine and TTS;
- write `InterviewTurn` rows and update `InterviewBotSession.sessionState` after each turn (so a crash mid-interview is resumable);
- enforce the max-question cap and conclusion.

### New — `backendskillmatrix/sockets/interviewSocket.js`

Registers an interview namespace/handlers on the existing `io` (from `server.js`). Events (names indicative):
- client→server: `interview:join { roomToken }`, `interview:audio <PCM16 chunk>`, `interview:barge-in`, `interview:leave`;
- server→client: `interview:bot-audio <frame>`, `interview:caption { partial|final, text }`, `interview:state { phase }`, `interview:question { text }`, `interview:ended { summaryReady }`.
`server.js` calls `registerInterviewSocket(io)` after `io` is created.

### New — `backendskillmatrix/services/sarvamTtsService.js`

Thin client for Sarvam Bulbul streaming TTS (`wss://api.sarvam.ai/text-to-speech/ws?model=bulbul:v2&send_completion_event=true`, header `api-subscription-key`). Sends a config message (`speaker`, `target_language_code`, `speech_sample_rate`, `output_audio_codec: linear16`) then `{"type":"text","data":{"text": ...}}`; streams back PCM frames. Exposes an abort/close handle so barge-in can cancel an in-flight synthesis. Model/speaker/language from env (§ Config).

### New — `backendskillmatrix/services/sarvamSttService.js`

Wraps the Sarvam streaming STT WebSocket (`wss://api.sarvam.ai/speech-to-text/ws`, model `saarika:v2.5`, header `api-subscription-key`). Pushes base64 PCM16/WAV frames (16 kHz mono); surfaces `type:"data"` transcript messages (`transcript`, `language_code`) and `type:"events"` VAD signals (`signal_type: START_SPEECH | END_SPEECH`) as callbacks. Sarvam ships an official SDK (`AsyncSarvamAI`) that may be used instead of a hand-rolled socket — decide during Phase 0 (the backend is Node; confirm a JS SDK exists or use the raw WS).

### Reused as-is (LLM path)
- `skillmatrix-apis/services/adaptiveInterviewEngine.ts` + `routes/interviewNextQuestion.ts` — question logic. Only the **model** changes (via `OPENROUTER_MODEL`), not this code.
- `skillmatrix-apis/routes/interviewEvaluateTurn.ts` — optional per-turn scoring, called async so it never blocks the live loop.
- `skillmatrix-apis/routes/interviewSummarize.ts` — final summary.
- `skillmatrix-apis/utils/groqClient.ts` — already OpenRouter-capable; set `OPENROUTER_MODEL=<gemini-3-flash slug>`.

### Frontend — new `frontendskillmatrix/src/components/Interview/InterviewRoom.jsx`

Mounted at `/interview/:roomToken` (the existing `/interview/*` route currently renders the camera recorder `InterviewPlatform.jsx`; this new room is a distinct page). Flow: validate token → pre-flight (mic + consent, reuse steps 1–3 UI of `InterviewPlatform.jsx`) → live room:
- captures mic via `AudioWorklet` → PCM16 → `socket.emit('interview:audio', ...)`;
- plays incoming bot audio via Web Audio (`AudioContext`), interruptible on `interview:state{phase:'listening'}`/barge-in;
- renders live captions + current question + a transcript rail + "End interview".

`InterviewPlatform.jsx` (camera/screen recorder) is left in place for the separate proctoring use-case; only routing is adjusted so `/interview/:roomToken` → `InterviewRoom`.

### Model changes (`backendskillmatrix/models/sequelize`)

**`interview.js`**
- Add `roomToken: { type: STRING, unique: true }` and `roomExpiresAt: { type: DATE }`.
- Add `'SkillMatrix AI'` to the `interviewPlatform` ENUM and make it the default; stop writing external values from the scheduling path (existing rows keep their values — non-destructive).
- `meetingLink` now holds the in-app room URL (or is left null and the URL derived from `roomToken`).

**`interviewBotSession.js`**
- `botMode` default → `'live-adaptive'`.
- Replace the "Teams-only" comment; repurpose `callId → socketSessionId`, `meetingSessionId → sttSessionId` (or drop both and add `socketSessionId`, `sttSessionId`). `sessionState` unchanged.

**`orgMeetingCredential.js`** — **delete** the model and its registration in `models/sequelize/index.js`; drop the `OrgMeetingCredentials` table in `scripts/sync-interview-bot-tables.js`.

### Controller / service changes
- `controllers/interviewController.js` `schedule` / `ensureBySession`: set `interviewPlatform: 'SkillMatrix AI'`, mint `roomToken` + `roomExpiresAt`, and send the room-link email. Add a public `validateRoom` handler mirroring `scheduledTestController.validateScheduledAssessment`.
- `routes/interviewRoutes.js`: add `GET /interviews/room/:roomToken` (public, no `authenticateJWT`).
- `services/interviewService.js` `sendInterviewInvite` + `services/interviewEmailService.js`: replace the Meet/Teams/Zoom calendar-link block with a single "Join your AI interview" button pointing at the room link. Delete the `switch(platform)` calendar-URL logic.

---

## Data flow summary

| # | Actor | Action |
|---|-------|--------|
| 1 | HR (frontend) | Schedule with `interviewMode.aiBot=true` |
| 2 | Backend | Create `Interview` (`SkillMatrix AI`, `roomToken`, `roomExpiresAt`); email `${FRONTEND_URL}/interview/${roomToken}` |
| 3 | Candidate | Open link → `GET /interviews/room/:roomToken` validates + activates |
| 4 | Candidate | Pre-flight: mic permission + consent |
| 5 | Frontend | `socket.emit('interview:join')`; stream PCM mic frames |
| 6 | Orchestrator | Start `InterviewBotSession`; open OpenAI Realtime STT; greet (TTS) |
| 7 | Loop | ask (TTS) ↔ listen (STT partials/final, barge-in) → persist `InterviewTurn` → next question (Gemini) |
| 8 | Orchestrator | On conclude: summarize; store `fullTranscript`/`feedbackSummary`/`rating`; status `completed` |
| 9 | HR | Review transcript + per-turn evaluation + summary in existing UI |

---

## Configuration (env)

| Var | Purpose | Default / note |
|-----|---------|----------------|
| `OPENROUTER_API_KEY` | LLM (brain) | already used by `groqClient` |
| `OPENROUTER_MODEL` | LLM model slug | Gemini 3 Flash — **verify exact slug** (e.g. `google/gemini-3-flash`) |
| `SARVAM_API_KEY` | STT + TTS | sent as header `api-subscription-key`; **gitignored `.env` only** |
| `SARVAM_STT_MODEL` | STT model | `saarika:v2.5` (transcribe) / `saaras:v3` (translate/auto-detect) |
| `SARVAM_STT_LANGUAGE` | STT language | `en-IN` or `unknown` (auto-detect) |
| `SARVAM_TTS_MODEL` | TTS model | `bulbul:v2` (or `bulbul:v3`) |
| `SARVAM_TTS_SPEAKER` | TTS voice | an `en-IN` speaker (e.g. `anushka` for v2) |
| `SARVAM_TTS_LANGUAGE` | TTS `target_language_code` | `en-IN` |
| `INTERVIEW_MAX_QUESTIONS` | loop cap | e.g. 12 (matches engine default) |
| `INTERVIEW_ROOM_EXPIRY_HOURS` | link validity | e.g. 48 (matches scheduled-test convention) |

> **§6.4 verification gate:** confirm the Gemini slug (OpenRouter models list) and the Sarvam STT/TTS model names, speaker names, sample rates, and streaming message/event schemas (Sarvam docs / official SDK) before hardcoding defaults. Sarvam STT input is 16 kHz PCM16 mono; Bulbul output is 22.05 kHz (v2) / 24 kHz (v3) PCM (`linear16`) — plan a resample so end-to-end audio stays consistent.

---

## Risks & decisions

- **Latency budget.** Target < ~1.2s from end-of-answer to first bot audio: Sarvam `END_SPEECH` + final transcript → Gemini Flash short question (~300–600ms) → Sarvam Bulbul first PCM frame (sub-250ms). If Gemini Flash question latency dominates, add LLM token streaming with incremental TTS.
- **Barge-in correctness.** The single source of truth for "candidate is speaking" is Sarvam's `START_SPEECH` VAD event; on it the orchestrator aborts/closes the TTS stream and flips the client to listening. The client also does local echo suppression so bot audio isn't fed back into STT as candidate speech.
- **Audio format.** Sarvam STT expects 16 kHz PCM16 mono in; Bulbul emits 22.05 kHz (v2) / 24 kHz (v3) PCM out. Capture the mic at 16 kHz and resample bot audio for playback (or pin a common rate) so nothing has to transcode mid-stream.
- **Language/accent.** Bulbul English is `en-IN` only; STT auto-detects and handles English + Indic + code-mixing. A strong fit for an India-based candidate pool; flagged if US/UK-accent English voices are ever required.
- **Single-provider voice layer.** STT+TTS on one Sarvam key simplifies ops/billing but is a single point of failure for voice — Phase 7 must add a clear "voice provider unavailable" failure path (session → `failed`, candidate sees a graceful message, no half-written turns).
- **Cost/abuse.** Room token is single-use, time-bounded, and rate-limited; the socket refuses audio until a valid `interview:join` with an active token.
- **Enum migration.** Adding `'SkillMatrix AI'` to the `interviewPlatform` ENUM on MSSQL/Sequelize is additive; do not drop existing values in the same change to avoid a destructive migration on historical rows.
