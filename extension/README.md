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

## Phase 2 — matching (implemented)
Attaching a job to a capture now runs the real match pipeline:

- On save with a job attached, the candidate is stored with `matchStatus: 'pending'`
  and a background match runs against that JD. `jobDescriptionId` is
  ownership-validated — a JD belonging to another recruiter is rejected with
  `400 {"errors":["jobDescriptionId not found"]}`.
- Scraped profiles have no resume file, so one is synthesized from the captured
  fields (`utils/profileToText.js` → a text PDF). Matching runs through the same
  `services/matchService.js` as bulk upload, so OCR fallback, hash dedupe and the
  consent email all apply identically.
- Captured candidates appear in **All Candidates** in the web app with a source
  badge and a match-status pill. Unmatched captures show `—` rather than `0%`.
- A capture saved without a job can be matched later from the table
  ("Attach job & match"), which also retries a failed match.
  API: `POST /api/extension/candidates/:id/match` (extension, Bearer) or
  `POST /api/captures/:id/match` (web app, cookie).

Match state lives on the candidate as `matchStatus`
(`skipped | pending | matched | failed`) plus `matchError`, `apiResponseId` and
`matchedAt`. Run `node scripts/sync-candidate-match-columns.js` once after
deploying to add those columns.

## Known limits
- Scraper selectors for LinkedIn/Naukri are best-effort and may need updating when
  those sites change their markup (`src/lib/linkedin.js`, `src/lib/naukri.js`).
- File-drop capture requires the `skillmatrix-apis` service to be running; scraping does not.
- A scraped profile carries less detail than a real CV (no dates, thin project
  descriptions, often no email), so its score reads lower than a file-drop of the
  same person. Compare like with like.
- Matching is dispatched per capture with no queue — a burst of captures makes a
  burst of matching-service calls.
- The table does not live-update while a match runs; the status settles on the
  next refresh.
