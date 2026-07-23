# Candidate Capture Browser Extension — Design

**Date:** 2026-07-23
**Status:** Approved (brainstorming) — ready for implementation planning
**Author:** venkatasaiaravind

## Summary

A Chromium (Chrome + Edge) Manifest V3 browser extension that lets recruiters
capture candidate profiles into SkillMatrix from three sources:

1. **LinkedIn** profile pages (DOM scrape via an injected "Save to SkillMatrix" button)
2. **Naukri** profile pages (DOM scrape via an injected button)
3. **Local files** — PDF / `.docx` / `.doc` dragged onto a floating drop-zone

Every capture normalizes to one candidate shape, opens a **review panel** where the
recruiter checks/edits fields and optionally attaches a target job, then saves via a
single ingest endpoint. Captures go to a job-agnostic **talent pool** by default; a
recruiter may optionally attach a job, which also runs the existing match pipeline.

## Goals

- One-click / drag-drop capture from LinkedIn, Naukri, and local resume files.
- Human review before anything is written (catch bad scrapes / bad parses).
- Pool-by-default storage, with optional job attachment reusing the existing
  match pipeline.
- Chrome + Edge from a single MV3 build.

## Non-Goals (YAGNI — explicitly deferred)

- Bulk multi-profile scraping / auto-scroll harvesting of search result lists.
- Firefox support (different WebExtension surface; add later if needed).
- Analytics / usage dashboards inside the extension.
- Any capture path that writes without recruiter review.

## Context: existing system

- **Repos:** `backendskillmatrix` (Express + Sequelize/MSSQL), `frontendskillmatrix`
  (React), `skillmatrix-apis` (Bun service: resume/JD extraction, matching, OCR/PDF).
- **Resume parsing already exists:** `skillmatrix-apis` `POST /resumeExtract` takes a
  multipart `resume` file and returns structured resume data
  (`routes/resumeExtract.ts` → `services/resumeExtractor.ts`, backed by
  `utils/pdfParser.ts`, `utils/ocrPdfText.ts`, `utils/pdfVisionText.ts`).
- **Candidates today are job-bound:** a "candidate" is an `ApiResponse` row
  (`backendskillmatrix/models/sequelize/apiResponse.js`) which requires
  `resumeId`, `jobDescriptionId` (**not null**), and `userId`. They are created by
  `POST /submit` (`routes/matchingRoutes.js`) which takes `resumes` + a
  `job_description`, matches, and stores `ApiResponse` rows.
- **Auth:** JWT. `POST /login` (`routes/authRoutes.js`) issues a token;
  protected routes use `authenticateJWT` (`middleware/auth`).
- **Consequence:** a job-agnostic pool candidate does not exist yet — the pool is
  genuinely new backend work (chosen approach below).

## Chosen approach: A — unified ingest endpoint + Candidate pool table, phased

Rejected alternatives:
- **B (reuse `/submit` with a hidden per-user "General Pool" JD):** no new tables but
  hacky semantics, meaningless match scores for pool rows, and scraped profiles must be
  faked into files.
- **C (make `ApiResponse.jobDescriptionId` nullable):** pool shows in the existing
  candidate table for free, but overloads the match-result table and ripples nullable-FK
  handling through every JD-assuming query.

A keeps the pool first-class and supports scraped structured JSON natively (no fake
files), at the cost of one new table + migration.

## Architecture

### New artifact

`backendskillmatrix/extension/` — new folder inside the `backendskillmatrix` repo
(on the `manas-code-share` branch). Chromium MV3. Plain JS/HTML/CSS build (no framework
required for Phase 1; keep it small and dependency-light).

### Extension components

| Part | Responsibility |
|---|---|
| `manifest.json` | MV3. Host permissions: `https://www.linkedin.com/in/*`, `https://*.naukri.com/*`, and the SkillMatrix API origin (configurable). Permissions: `storage`, `activeTab`, `scripting`, `sidePanel`. |
| Content script — LinkedIn scraper (`content/linkedin.js`) | Runs on LinkedIn profile pages. Reads profile DOM → normalized `parsedData`. Injects a "Save to SkillMatrix" button. |
| Content script — Naukri scraper (`content/naukri.js`) | Same for Naukri profile pages. |
| Content script — drop-zone (`content/dropzone.js`) | Floating dock (bottom-right) on all pages. Accepts dragged PDF/`.docx`/`.doc`. |
| Side panel (`panel/panel.html`, `panel/panel.js`) | The **review panel**: editable parsed fields, source badge, optional job selector, Save button. Shared by both capture paths. |
| Background service worker (`background.js`) | Holds JWT in `chrome.storage.local`. Calls backend (login, list jobs, ingest). Routes messages between content scripts and panel. |
| Popup (`popup/popup.html`, `popup/popup.js`) | Login (SkillMatrix email/password) + settings (API base URL). |

### Backend additions

- **`POST /candidates/ingest`** (JWT-protected). Accepts either:
  - JSON body: `{ source, parsedData, rawText?, sourceUrl?, jobDescriptionId? }` (scrape path), or
  - multipart: `resume` file + `parsedData` (JSON string) + optional `jobDescriptionId` (file path).
  - Behavior (Phase 1): if a file/`rawText` is present, parse via existing
    `resumeExtractor` as needed; if `jobDescriptionId` is present, run the existing
    match pipeline to produce an `ApiResponse`. Returns the created candidate
    (and match result when applicable).
- Endpoint placement: exposed through `backendskillmatrix` (JWT + Sequelize live there);
  it may delegate parsing/matching to `skillmatrix-apis` exactly as `POST /submit`
  already does.

## Data model

### `parsedData` — the normalized candidate shape (one shape for all sources)

```json
{
  "name": "string",
  "email": "string",
  "phone": "string",
  "location": "string",
  "headline": "string (current title)",
  "totalExperienceYears": 0,
  "skills": ["string"],
  "experience": [
    { "company": "string", "title": "string", "start": "string", "end": "string", "description": "string" }
  ],
  "education": [
    { "institution": "string", "degree": "string", "year": "string" }
  ],
  "source": "linkedin | naukri | pdf | docx",
  "sourceUrl": "string (profile URL when scraped)",
  "rawText": "string (full text fallback for re-parse/audit)"
}
```

- Scrapers map DOM → this shape.
- `/resumeExtract` output is mapped → this shape by a normalizer.
- The review panel edits this shape.
- Ingest receives this shape.

### `Candidate` pool table (Phase 2, Sequelize)

| Column | Type | Notes |
|---|---|---|
| `id` | UUID | PK |
| `userId` | UUID | owner (recruiter) |
| `name` | STRING | |
| `email` | STRING | |
| `phone` | STRING | |
| `source` | STRING | linkedin/naukri/pdf/docx |
| `sourceUrl` | STRING | nullable |
| `parsedData` | JSON | full normalized shape |
| `resumeId` | UUID | nullable (present when a file was uploaded) |
| `dedupeHash` | STRING | unique |
| `createdAt`/`updatedAt` | timestamps | |

Dedupe: `dedupeHash = hash(userId + (email || phone || sourceUrl))`. Re-capturing an
existing candidate updates the row instead of duplicating.

## Data flow

**Scrape path (LinkedIn / Naukri):**
1. Recruiter opens a profile; content script injects "Save to SkillMatrix".
2. Click → scrape DOM → `parsedData` (source = linkedin/naukri, `sourceUrl` set).
3. Side panel opens pre-filled; recruiter edits, optionally picks a job.
4. Save → `POST /candidates/ingest` as JSON (no file).

**File path (PDF / Word):**
1. Recruiter drags a file onto the dock.
2. Background posts the file to `/resumeExtract`; response normalized → `parsedData`
   (source = pdf/docx).
3. Side panel opens pre-filled; recruiter edits, optionally picks a job.
4. Save → `POST /candidates/ingest` as multipart (file + `parsedData`).

Both paths converge on one review panel and one ingest endpoint.

## Auth

- Popup login → `POST /login` → JWT stored in `chrome.storage.local`.
- Background attaches `Authorization: Bearer <jwt>` to every backend call.
- `401` → panel shows "session expired, log in again"; captured data is retained in the
  panel, not lost.
- **Nothing leaves the browser except on explicit Save.** No auto-send, no background
  harvesting.

## Error handling

| Failure | Behavior |
|---|---|
| Scraper selector misses (DOM changed) | Fill what parsed; empty required fields flagged (highlighted) in the panel; recruiter completes manually. Never silently save garbage. |
| `/resumeExtract` fails / unsupported file | Panel shows error, keeps the file, offers retry. |
| Not on a supported profile page | "Save" button not injected; the drop-zone dock still works for files. |
| Duplicate candidate | Ingest returns the existing record + an `updated` flag; panel shows "already in system, updated." |
| Offline / API unreachable | Save disabled with a reason; captured data held in the panel (not lost). |

## Testing strategy

- **Scraper unit tests:** saved LinkedIn/Naukri profile HTML fixtures → assert
  `parsedData` mapping. Primary guard against selector rot.
- **Normalizer tests:** `/resumeExtract` sample output → asserts correct `parsedData`.
- **Ingest endpoint tests:** JSON-only; multipart + file; with and without
  `jobDescriptionId`; dedupe/update path.
- **Manual E2E checklist:** real LinkedIn + Naukri profile pages, plus a sample
  PDF/`.docx` from `sample-data/`, end-to-end to a saved candidate.

## Risks & constraints

- **Scraping ToS / brittleness:** LinkedIn/Naukri scraping runs client-side inside the
  recruiter's own authenticated session, only on explicit button click (standard
  sourcing-tool model). It is against LinkedIn ToS in spirit and DOM selectors are
  brittle — they will need periodic maintenance. HTML fixtures + isolated scraper
  modules keep the blast radius small. Acceptable for internal recruiter use.
- **Cross-repo endpoint:** ingest touches both `backendskillmatrix` (auth, Sequelize,
  new table) and `skillmatrix-apis` (parse/match). Keep the boundary identical to the
  existing `/submit` split.

## Scope & phasing

**Phase 1 (buildable from this spec):**
- Extension: `manifest.json`, LinkedIn + Naukri scrapers with injected button,
  drop-zone dock, review side panel, popup login, background worker.
- Backend: `POST /candidates/ingest` accepting JSON / multipart + optional
  `jobDescriptionId` (job match via existing pipeline).
- Client-side `parsedData` normalization for both paths.

**Phase 2 (follow-up spec):**
- `Candidate` pool Sequelize table + migration + persistence + dedupe.
- Frontend talent-pool list view surfacing pool candidates.

## Open questions

None blocking Phase 1. Deferred to Phase 2 planning: exact pool list-view placement in
`frontendskillmatrix`, and whether pool candidates should be promotable to a job match
retroactively from the web app.
