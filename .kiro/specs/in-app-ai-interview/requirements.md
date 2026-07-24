# Requirements: In-App AI Interview

## Overview

Replace the previously-planned "AI bot joins an external meeting" architecture (Microsoft Teams / Google Meet / Zoom via Azure AD + the Graph Calling API) with an **in-app, real-time voice interview** conducted by an AI bot **inside SkillMatrix itself**. When an interview is scheduled, the candidate is emailed a token-gated link that opens the interview room in the SkillMatrix web app — no external meeting platform, no separate window, no calendar integration.

The bot conducts a full-duplex spoken interview: it speaks a question, the candidate answers by voice, the answer is transcribed live, and the bot adapts the next question to what was said. The candidate can interrupt (barge-in) while the bot is speaking.

### Model stack (decided)

| Role | Provider / Model | Access |
|------|------------------|--------|
| LLM (adaptive questioning, evaluation, summary) | **Gemini 3 Flash** | OpenRouter chat completions (existing `groqClient`) |
| STT (streaming transcription + VAD) | **Sarvam Saarika / Saaras** (`saarika:v2.5` / `saaras:v3`) | **Sarvam streaming WebSocket** `wss://api.sarvam.ai/speech-to-text/ws` |
| TTS (bot voice) | **Sarvam Bulbul** (`bulbul:v2` / `bulbul:v3`, streaming) | **Sarvam streaming WebSocket** `wss://api.sarvam.ai/text-to-speech/ws` |

> Interaction model: **true full-duplex realtime** (barge-in + live captions). Sarvam's streaming STT emits built-in VAD events (`START_SPEECH` / `END_SPEECH`) that drive both turn-taking and barge-in; Sarvam Bulbul streams TTS at sub-250ms latency. Both STT and TTS use a single `SARVAM_API_KEY` (HTTP header `api-subscription-key`). The whole voice layer is one provider; only the "brain" (Gemini) is separate, on OpenRouter.
>
> **Language / accent:** Sarvam targets Indian languages + English (`en-IN`, Indian-accent English), and handles code-mixed speech well — a strong fit for an India-based candidate pool. Note Bulbul does **not** offer US/UK-accent English voices; if the candidate pool needs those, revisit TTS.

---

## Requirements

### 1. Scheduling produces an in-app interview + emailed room link

**1.1** When an interview is scheduled with the AI-bot mode enabled (`interviewMode.aiBot === true`), the system MUST create an `Interview` row linked to the originating `ScheduledTest` and mint a unique, unguessable `roomToken` (UUID) plus a `roomExpiresAt`.

**1.2** The candidate MUST be emailed a link of the form `${FRONTEND_URL}/interview/${roomToken}` that opens the in-app interview room. This replaces the previous Meet/Teams/Zoom "Add to Calendar" email content.

**1.3** The interview's platform MUST be recorded as in-app (`'SkillMatrix AI'`), never an external meeting platform. No `meetingLink` to an external service is generated.

**1.4** Scheduling MUST reuse the existing token/link conventions established by `ScheduledTest` (`token` + `testLink` + `validateScheduledAssessment`) rather than inventing a parallel mechanism.

### 2. Candidate room access is token-gated and time-bounded

**2.1** A public (unauthenticated) endpoint MUST validate `roomToken` and return one of: valid, not-yet-active (before scheduled time), expired, already-completed, or cancelled — mirroring `scheduledTestController.validateScheduledAssessment`.

**2.2** On first valid access the interview status MUST transition `scheduled → active` (activation timestamp recorded); an expired link MUST transition to `expired` and be refused.

**2.3** The room MUST present a pre-flight step before the interview begins: microphone permission + device check, and an explicit recording/AI-processing consent (reusing the consent pattern already in `InterviewPlatform.jsx`).

### 3. Real-time full-duplex voice interview

**3.1** The candidate's microphone audio MUST stream to the backend over the existing **socket.io** connection (already initialized in `server.js`), not a newly-added WebSocket server.

**3.2** The bot MUST speak each question aloud (streamed TTS audio played in the browser) and MUST display live captions of the candidate's speech as it is transcribed.

**3.3** The system MUST support **barge-in**: if the candidate begins speaking while the bot is talking, bot TTS playback MUST stop promptly and the candidate's speech MUST be captured.

**3.4** End-of-utterance MUST be detected via the STT provider's server-side VAD (no fixed "press to stop" requirement), so turns advance naturally.

**3.5** Each question MUST be generated adaptively from the job description, résumé, and the transcript so far, reusing `adaptiveInterviewEngine` / `interviewNextQuestion`. The loop MUST terminate on `shouldConclude` or a configured max-question cap.

**3.6** The bot MUST open with a brief greeting and end with a brief closing statement.

### 4. Persistence, evaluation, and reporting

**4.1** Each question/answer exchange MUST be persisted as an `InterviewTurn` (question, transcript, per-turn evaluation, audio path), mirroring the existing `voiceAnswer` shape so the report layer can render it unchanged.

**4.2** Live-session orchestration state MUST be tracked on `InterviewBotSession` (status lifecycle `pending → joining → in-progress → completed | failed | cancelled`, resumable `sessionState`).

**4.3** On completion the full transcript MUST be summarized via the existing `interviewSummarize` service and stored on the `Interview` (`fullTranscript`, `feedbackSummary`, `rating`); status MUST become `completed`.

**4.4** HR MUST be able to review the transcript, per-turn evaluations, and summary from the existing candidate/interview review UI.

### 5. Remove the external-meeting integration

**5.1** The `OrgMeetingCredential` model (Azure AD/Graph consent state) MUST be removed, along with any Graph Calling API / Azure consent code paths, routes, and env references that exist solely to let a bot join an external meeting.

**5.2** The `InterviewBotSession` "Teams-only" assumptions MUST be updated: `botMode` default becomes `live-adaptive`; Graph correlation fields (`callId`, `meetingSessionId`) are repurposed to in-app session identifiers or removed.

**5.3** The `Interview.interviewPlatform` external-meeting ENUM values and the Meet/Teams/Zoom calendar-link email code MUST be retired from the scheduling and email paths. Existing historical rows MUST NOT break (non-destructive enum handling).

**5.4** No new dependency on Microsoft Graph, Azure AD, Zoom, or Google Meet SDKs may be introduced.

### 6. Configuration & provider wiring

**6.1** The LLM MUST be switched to Gemini 3 Flash on OpenRouter via existing config (`OPENROUTER_API_KEY`, `OPENROUTER_MODEL`) — no hardcoded provider in the interview path.

**6.2** STT MUST use `SARVAM_API_KEY` (header `api-subscription-key`) against Sarvam's streaming STT WebSocket, with a configurable model (default `saarika:v2.5` for faithful transcription; `saaras:v3` where translate/auto-detect is wanted) and language.

**6.3** TTS model, speaker/voice, and language MUST be configurable (default `bulbul:v2`, an `en-IN` speaker, `linear16`/PCM output) so the voice can be swapped without code changes — same `SARVAM_API_KEY`.

**6.4** Exact provider identifiers (Gemini 3 Flash slug on OpenRouter; Sarvam STT/TTS model names, speaker names, sample rates, and the streaming WebSocket message/event schemas) MUST be verified against the live provider APIs/SDK during implementation before being committed as defaults.

**6.5** The `SARVAM_API_KEY` (and all provider keys) MUST live only in the backend `.env` (gitignored) — never in the spec, source, or committed config.

---

## Out of scope (this spec)

- Video capture/proctoring of the candidate (the current `InterviewPlatform.jsx` camera/screen recorder is separate; this spec covers the voice interview room).
- Live human-recruiter participation in the AI interview.
- Migrating existing `voiceQuestions` (pre-generated voice MCQ) flows — the adaptive live bot supersedes them for `aiBot` mode but does not delete that data.
