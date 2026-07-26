# SkillMatrix Candidate Capture (Chromium MV3)

Capture candidate profiles from LinkedIn, Naukri, and dropped PDF/Word files
into SkillMatrix.

## Install (unpacked)
1. Run the backend (`backendskillmatrix`): `npm run dev` (default `http://localhost:5000`).
2. Also run the `skillmatrix-apis` service (default `http://localhost:3001`) — the
   backend proxies resume extraction to it (via the `RESUME_JD_MATCHING` origin).
   File-drop capture needs it; LinkedIn/Naukri scraping does not.
3. Chrome/Edge → `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `backendskillmatrix/extension`.
4. Click the extension icon → **Settings** → set the **API base URL** to the backend
   origin (default `http://localhost:5000`). A single base URL now covers login, jobs,
   candidate ingest, **and** resume extraction (the backend forwards extraction to the
   apis service at `POST /api/extension/resume-extract`).
5. Log in with a SkillMatrix recruiter account.

## Use
- **LinkedIn / Naukri:** open a profile → click the floating **Save to SkillMatrix**
  button → review fields in the side panel → optionally pick a job → **Save**.
- **PDF / Word:** drag the file onto the bottom-right **Drop resume** dock →
  review → **Save**.

## Tests
`cd backendskillmatrix/extension && npm test`

## Manual E2E
See [E2E-MANUAL.md](E2E-MANUAL.md) for a step-by-step checklist (8 tests covering LinkedIn/Naukri scrape, file drop, dedupe, validation, and backend API).

## Known limits (Phase 1)
- Scraper selectors for LinkedIn/Naukri are best-effort and may need updating when
  those sites change their markup (`src/lib/linkedin.js`, `src/lib/naukri.js`).
- Captured candidates land in the talent pool; attaching a job stores the tag but
  does **not** run the match pipeline yet (Phase 2). The stored `jobDescriptionId`
  is not yet ownership-validated — that lands with Phase 2's match wiring.
- File-drop capture requires the `skillmatrix-apis` service to be running; scraping does not.
- No dedicated pool view in the web app yet (Phase 2) — verify via
  `GET /api/extension/candidates`.
