# SkillMatrix — Run Guide (for local development)

Welcome! This guide gets the **whole SkillMatrix stack** running on your laptop.

The product is split across **three repositories**. You need all three checked out
side by side:

| Repo | Role | Port | Runtime |
|------|------|------|---------|
| `backendskillmatrix` | Main API — auth, matching, assessments, offers, etc. | **5000** | Node.js (Express) |
| `skillmatrix-apis` (a.k.a. hr-tools) | AI service — JD validate/extract, matching, MCQ/voice gen, evaluation | **3001** | Bun + TypeScript |
| `frontendskillmatrix` | Web UI (SPA) | **3000** | React + Vite |

Plus one supporting service:

| Service | Role | Port |
|---------|------|------|
| Redis | LLM response cache for the AI service (optional but recommended) | **6379** |

> The AI service also *optionally* talks to MongoDB (only for the natural-language
> DB-query feature) and remote audio/video evaluation services. The core flows
> (login, matching, JD validation, MCQ) do **not** need MongoDB.

---

## 1. Prerequisites

Install these first:

- **Node.js 20+** and npm — for backend and frontend. https://nodejs.org
- **Bun** — for the AI service (`skillmatrix-apis`). https://bun.sh
  - Windows: `powershell -c "irm bun.sh/install.ps1 | iex"`
- **Docker Desktop** — for Redis (easiest way). https://www.docker.com
  - (Alternatively install Redis natively, or skip it — the AI service runs without
    a cache, just slower.)
- **Git**.

You will also need the **real secret values** (API keys, DB password, storage key,
SMTP password). These are **not** in the repos. **Ask the project owner** and put
them in your local `.env` files (see step 3).

---

## 2. Clone all three repos

Put them in one folder, side by side:

```bash
mkdir skill-matrix && cd skill-matrix
git clone https://github.com/naipunyaailabs/backendskillmatrix.git
git clone https://github.com/naipunyaailabs/frontendskillmatrix.git
git clone https://github.com/naipunyaailabs/skillmatrix-apis.git
```

Then check out this shared branch in each (that's where the current code lives):

```bash
cd backendskillmatrix  && git checkout manas-code-share && cd ..
cd frontendskillmatrix && git checkout manas-code-share && cd ..
cd skillmatrix-apis    && git checkout manas-code-share && cd ..
```

---

## 3. Configure environment (`.env`) — do this per repo

Every repo ships a `.env.example`. Copy it to `.env` and fill in the real values.
**`.env` is gitignored — never commit it.**

```bash
# in each repo:
cp .env.example .env      # then edit .env
```

- **backendskillmatrix/.env** — the big one. Needs: Azure SQL (`MSSQL_*`), JWT secret,
  LLM keys (`OPENROUTER_API_KEY` / `GROQ_API_KEY`), Azure Blob storage connection
  string, SMTP creds. Get every `REPLACE_ME` value from the owner.
- **skillmatrix-apis/.env** — LLM keys (`OPENROUTER_API_KEY` / `GROQ_API_KEY`),
  `REDIS_URL` (leave `redis://localhost:6379` if using the Docker Redis below).
- **frontendskillmatrix/.env** — just `VITE_BACKEND_URL=http://localhost:5000`
  (default is already correct for local).

> **Important:** the backend and the AI service must agree on the AI URLs.
> When running locally (not Docker), the backend's `.env` points at
> `http://localhost:3001/...`. If those say `http://hr-tools:3001/...` you'll get
> `ENOTFOUND hr-tools` — that hostname only exists inside Docker. See Troubleshooting.

---

## 4. Start Redis (optional but recommended)

```bash
docker run -d --name skillmatrix-redis -p 6379:6379 redis:7-alpine
# verify:
docker exec skillmatrix-redis redis-cli ping   # -> PONG
```

If you skip this, set nothing special — the AI service logs a warning and runs with
the cache disabled.

---

## 5. Install dependencies

```bash
cd backendskillmatrix  && npm install            && cd ..
cd frontendskillmatrix && npm install            && cd ..
cd skillmatrix-apis    && bun install            && cd ..
```

---

## 6. Run — start in this order (3 terminals)

Order matters: the AI service first, then backend, then frontend.

**Terminal 1 — AI service (hr-tools):**
```bash
cd skillmatrix-apis
bun run dev            # watch mode; http://localhost:3001
```

**Terminal 2 — Backend API:**
```bash
cd backendskillmatrix
npm run dev            # nodemon; http://localhost:5000
```

**Terminal 3 — Frontend:**
```bash
cd frontendskillmatrix
npm run dev            # Vite; http://localhost:3000
```

Open **http://localhost:3000** and log in with the seed admin
(`ADMIN_EMAIL` / `ADMIN_PASSWORD` from the backend `.env`).

---

## 7. Verify it works

- Backend health: open http://localhost:5000/health → should return OK.
- AI service: http://localhost:3001/ returns 404 (means it's up; there's no `/` route).
- In the UI: go to **AI Matching**, pick/upload a JD, click **Validate Job Description**.
  A successful validation confirms backend ↔ AI service ↔ LLM are all wired.

---

## 8. Live reload behaviour

- **Frontend (Vite):** edits hot-reload instantly in the browser.
- **Backend (nodemon) & AI service (bun --watch):** the process **restarts** on save
  (a brief blip; socket clients reconnect). They do **not** watch `.env` — after
  editing `.env`, restart that process (in nodemon type `rs`, or Ctrl+C and rerun).

---

## 9. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `getaddrinfo ENOTFOUND hr-tools` in backend | AI URLs point at the Docker hostname while running locally | In `backendskillmatrix/.env`, set the AI URLs to `http://localhost:3001/...`, restart backend |
| `No response from JD validation service` in UI | AI service (3001) not running, or above URL issue | Start `skillmatrix-apis` (`bun run dev`); check the URL |
| `[Redis] getaddrinfo ENOTFOUND` | `REDIS_URL` points at a remote/cluster host | Use `redis://localhost:6379` + run the Docker Redis; or ignore (cache just disabled) |
| `[MongoDB] Failed to connect` in AI service | Mongo host is a remote/cluster name | Safe to ignore unless you need the NL→DB-query feature |
| Backend won't start / DB errors | `MSSQL_*` not set or wrong | Get the Azure SQL creds from the owner, or point at your own SQL Server |
| Blank UI / API calls fail | `VITE_BACKEND_URL` wrong | Set it to `http://localhost:5000`, restart Vite |

---

## 10. Docker (alternative to running individually)

There's a `docker-compose.yml` at the top level that runs Redis + all three services
together. It uses the internal hostname `hr-tools` for the AI service (which is why
local `.env` uses `localhost` instead). To use it, provide the per-service `.env`
files and run `docker compose up -d --build`. For day-to-day development the
three-terminal setup above is usually easier.

---

**Questions?** Ping the project owner for the secret values and for access to the
three GitHub repos. Happy hacking!

---

## AI Voice Interview (in-app bot)

The in-app AI interview replaces the old external-meeting flow. Voice = **Sarvam AI**
(streaming STT + TTS over WebSocket); brain = **Gemini 3 Flash** via OpenRouter.

### One-time setup
1. **Env (backend `.env`):** `SARVAM_API_KEY`, `SARVAM_STT_MODEL`, `SARVAM_TTS_MODEL`,
   `SARVAM_TTS_SPEAKER`, `SARVAM_TTS_LANGUAGE`, `AI_SERVICE_BASE_URL`,
   `INTERVIEW_MAX_QUESTIONS`, `INTERVIEW_ROOM_EXPIRY_HOURS` (see `.env.example`).
2. **Env (apis `.env`):** `INTERVIEW_LLM_MODEL=google/gemini-3-flash-preview`.
3. **DB migration (required):** `node scripts/sync-interview-bot-tables.js`
   — adds the `Interview` room-link columns and creates `InterviewBotSessions` /
   `InterviewTurns`. On Azure SQL, verify the `interviewPlatform` / `status` ENUM
   CHECK constraints accept the new values (`SkillMatrix AI`, `active`, `expired`).
4. **Verify Sarvam (recommended):** `node scripts/probe-sarvam.js` — logs the real
   Sarvam WS frames so you can confirm the parsers in `services/sarvam*Service.js`.

### Flow
- HR opens a scheduled test → **AI Voice Interview** section → picks a time →
  **Schedule & Email Invite** (`POST /api/interviews/schedule`).
- Candidate gets an email with `${FRONTEND_URL}/interview/:roomToken`, opens it,
  does the mic + consent preflight, and talks to the bot.
- When done, the transcript + summary + rating appear back in the same section.
