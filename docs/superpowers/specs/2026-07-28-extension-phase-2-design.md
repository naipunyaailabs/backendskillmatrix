# Candidate Capture Extension, Phase 2 — Design

**Date:** 2026-07-28
**Status:** Approved (brainstorming) — ready for implementation planning
**Author:** venkatasaiaravind
**Follows:** [2026-07-23-candidate-capture-browser-extension-design.md](2026-07-23-candidate-capture-browser-extension-design.md)

## Summary

Phase 1 shipped capture: recruiters save LinkedIn, Naukri, and dropped-file
profiles into a `Candidates` pool. Three limits were deferred to Phase 2 and are
recorded in `extension/README.md`:

1. Attaching a job stores `jobDescriptionId` but never runs the match pipeline.
2. `jobDescriptionId` is not ownership-validated.
3. Captured candidates are invisible in the web app.

Phase 2 closes all three. Captures run through the real match pipeline in the
background, the ingest endpoint rejects job ids the caller does not own, and
unmatched captures surface in All Candidates with an action to attach a job and
match.

## Goals

- Every capture with a job attached produces a real `ApiResponse` with a real score.
- LinkedIn/Naukri captures match despite having no resume file.
- A capture never fails because the matching service is slow or down.
- Captures are visible and actionable in the web app.
- `jobDescriptionId` cannot reference another recruiter's job.

## Non-Goals (YAGNI — explicitly deferred)

- Scraper selector hardening for LinkedIn/Naukri markup changes.
- Bulk capture (search-results pages, multi-profile queues).
- Re-matching one candidate against a second job description.
- A dedicated pool-only page in the web app.
- Automatic retry of failed matches. Retry is user-triggered.

## Context: existing system

`matchingController.submit` is the only path that produces a match today. Per
job description it: resolves or creates `JobDescription` and `Resume` rows plus
blobs, skips pairs whose `ApiResponse` already exists under
`hash = resumeHash-jdHash`, POSTs **all** pending resumes in **one** multipart
request to `RESUME_JD_MATCHING`, retries individually through OCR when the
failure looks like unreadable text, creates `ApiResponse`, fires a consent email
via `setImmediate`, and emits `apiResponseUpdated` over socket.io.

The single-request batching is deliberate: the matching service re-extracts the
job description on every request, which dominated the cost of multi-resume
submissions. Any refactor must preserve it.

`matchingController.candidateFiltering` merges three sources into All
Candidates — `ApiResponse`, `ScheduledTest`, and job-portal `Application` — and
tags each with a `canonicalId` from `identityService`. The extension's
`Candidate` table is not among them.

`CandidateTable.jsx` already subscribes to the `apiResponseUpdated` socket
event, so a match completing in the background updates an open page with no
polling.

Two helpers Phase 2 depends on already exist: `buildTextPdf(text, title)` in
`services/ocrService.js` returns a PDF buffer, and `getS3ReadStream` +
`streamToBuffer` in `utils/storage.js` recover a stored blob as a buffer.

## Chosen approach: extract the match core into a service

`services/matchService.js` takes ownership of the per-pair match sequence.
`matchingController.submit` keeps its HTTP concerns and delegates the middle;
the extension calls the same service. One code path means the OCR fallback,
hash dedupe, consent email, and socket emit apply to captured candidates
automatically.

Rejected alternatives:

- **Duplicate the axios call in `extensionController`.** Nothing existing
  breaks, but OCR fallback, consent email, socket emit, and hash dedupe are each
  reimplemented or silently dropped, and the two paths drift on the first fix.
- **Have the extension call `/api/submit` over internal HTTP.** Requires forging
  `req.user` and `req.files`, adds a network hop, and produces untraceable
  failures.

The cost of the chosen approach is touching a production-critical path, which
the testing strategy below addresses directly.

## Architecture

### New artifacts

| File | Purpose |
|---|---|
| `services/matchService.js` | `runMatchBatch`, `runMatch`, `runCandidateMatch` |
| `utils/profileToText.js` | `parsedData` → plain-text resume |
| `tests/unit/profileToText.test.js` | text rendering across profile shapes |
| `tests/unit/matchService.test.js` | batching, OCR trigger, dedupe, status transitions |
| `tests/unit/extensionIngest.test.js` | ownership rejection |

### `matchService` interface

```js
runMatchBatch({ userId, resumes: [{ buffer, filename }], jd: { buffer, filename } })
  → { results: [{ resumeId, jobDescriptionId, apiResponse, reused }],
      failures: [{ filename, reason }] }

runMatch({ userId, resume, jd })      // wrapper over a batch of one

runCandidateMatch(candidateId)        // loads a Candidate, resolves buffers,
                                      // calls runMatch, writes status back
```

`runMatchBatch` is primary so bulk upload keeps its single-request behavior.

### Changed files

- `controllers/matchingController.js` — `submit` delegates to `runMatchBatch`;
  retains multer handling, response shape, `duplicateCount`, and the automatic
  job-posting side effect. `candidateFiltering` gains a fourth source.
- `controllers/extensionController.js` — `ingest` validates JD ownership and
  fires a background match; new `matchCandidate` handler.
- `routes/extensionRoutes.js` — new route; four columns added to the table-ensure
  SQL.
- `frontendskillmatrix/src/components/Candidates/CandidateTable.jsx` — source
  badge, match-status pill, filter option, attach-job modal.

The work spans two git repositories: `backendskillmatrix` (items above except
the last) and `frontendskillmatrix` (the last). They are committed separately.

## Data model

`Candidate` gains four columns:

| Column | Type | Meaning |
|---|---|---|
| `matchStatus` | STRING | `skipped` \| `pending` \| `matched` \| `failed` |
| `matchError` | STRING(1024) | last failure reason; null on success |
| `apiResponseId` | UUID, null | resulting `ApiResponse` |
| `matchedAt` | DATE, null | completion timestamp |

`sequelize.sync` is broken for MSSQL in this project, so the `Candidates` table
is created by raw SQL at the top of `routes/extensionRoutes.js`. The new columns
are added in the same place under the same idempotent guard:

```sql
IF COL_LENGTH('Candidates','matchStatus') IS NULL
  ALTER TABLE Candidates ADD matchStatus NVARCHAR(16) NULL;
```

Existing rows read as `matchStatus = 'skipped'`; a one-time `UPDATE` sets the
column so the value is explicit rather than inferred from null.

`matchStatus` values mean:

- `skipped` — no job description attached, so there is nothing to match against.
- `pending` — a match has been dispatched and has not yet resolved.
- `matched` — an `ApiResponse` exists; `apiResponseId` points to it.
- `failed` — the match was attempted and did not produce a result.

## Data flow

### Ingest — `POST /api/extension/candidates`

1. `validateIngestPayload` as today.
2. If `jobDescriptionId` is present, load
   `JobDescription.findOne({ where: { id, userId: req.user.id } })`. A miss
   returns `400 { errors: ['jobDescriptionId not found'] }`.
3. Create or update the `Candidate` with
   `matchStatus = jobDescriptionId ? 'pending' : 'skipped'`.
4. Respond `200` immediately with the unchanged body shape.
5. `setImmediate(() => runCandidateMatch(candidate.id))`.

### `runCandidateMatch(candidateId)`

1. Load the candidate. Return early unless `matchStatus === 'pending'`.
2. JD buffer ← `getS3ReadStream` + `streamToBuffer` on the job description's `s3Key`.
3. Resume buffer:
   - **File-drop capture** (`candidate.resumeId` set) — read the stored blob.
   - **Scrape capture** — `buildTextPdf(profileToText(parsedData))`, filename
     `<name>-<source>.pdf`.
4. `runMatch({ userId, resume, jd })`.
5. Success — write `matchStatus:'matched'`, `apiResponseId`, `matchedAt`,
   `matchError: null`, and the `Resume` id that `runMatch` created from the
   buffer, so the synthesized resume is viewable in the Details panel. A
   `reused: true` result — the same resume and job description were already
   matched — is a success and writes the same fields; it is not re-matched.
6. Failure — write `matchStatus:'failed'` and `matchError`.

### Attach a job later — `POST /api/extension/candidates/:id/match`

Body `{ jobDescriptionId }`, optional when the candidate already has one.
Ownership-checks the candidate and the job description, sets `pending`, fires
the same background run, returns `202 { matchStatus: 'pending' }`. This one
endpoint serves both attach-later and retry-after-failure.

### Web app visibility

A *matched* capture already has an `ApiResponse` under the recruiter's `userId`,
so it reaches All Candidates through the existing first source as
`source:'match'`. The fourth source therefore carries only `skipped`, `pending`,
and `failed` rows, and the existing `seenEmails` guard prevents double-listing.

In `candidateFiltering`, after the job-application block:

```js
Candidate.findAll({ where: { userId: req.user.id } })
  → skip when the email is already in seenEmails
  → makeCandidate('ext', row, { ..., source: 'extension' })
  → carry matchStatus, matchError, and sourceUrl through
```

Identity tagging is unchanged: the new rows flow through the same
`resolveForUser` pass that assigns `canonicalId`.

## Frontend

- Source badge for `extension`, alongside the existing match / scheduled-test /
  job-application badges.
- Match-status pill: `Not matched`, `Matching…`, or `Match failed` with the
  reason on hover.
- `extension` added to the existing source filter.
- **Attach job & match** action on `skipped` and `failed` rows, opening a modal
  listing the recruiter's job descriptions and calling the match endpoint. The
  row flips to `Matching…`; the `apiResponseUpdated` socket event replaces it
  with the real match when it completes.

## Error handling

- A capture is committed before any match is attempted, so a matching-service
  outage never loses a candidate.
- `runCandidateMatch` catches its own exceptions. Nothing awaits it, and an
  unhandled rejection inside `setImmediate` terminates the process.
- A job description blob missing from storage is recorded as `failed` with that
  reason.
- Ownership failures return `400` with the same message whether the job
  description is missing or belongs to another recruiter, so the endpoint cannot
  be used to probe for valid ids.
- No automatic retry. Failed rows stay visible and are retried by the recruiter.

## Testing strategy

In dependency order:

1. **Regression tests for `submit`, written before it is touched.** With axios
   mocked: a batch of N resumes produces one request, OCR fires only on
   text-extraction errors, and an existing `resumeHash-jdHash` pair is reused
   rather than re-matched. This is the safety net for the extraction.
2. `profileToText` — sparse profile, full profile, missing fields, skill arrays
   arriving as both arrays and comma strings.
3. `runCandidateMatch` with `matchService` mocked — status transitions for
   scrape, file-drop, no-JD, and failure.
4. Ownership rejection — a foreign `jobDescriptionId` returns `400` and writes
   no `Candidate` row.

Node's built-in test runner under `tests/unit/`, matching the candidate-identity
work of 2026-07-27.

## Risks & constraints

- **Refactoring a production path.** `submit` handles every bulk upload.
  Mitigated by writing the regression tests first and keeping the extraction
  behavior-preserving.
- **Synthesized-resume match quality.** A scraped profile carries less signal
  than a real resume, so scores will read lower than a file-drop of the same
  candidate. `profileToText` is where that is tuned; it is deliberately a pure
  function so its output can be inspected without running a match.
- **Matching cost per capture.** Every capture with a job attached is now a
  matching-service call. Acceptable at current capture volume; bulk capture is
  out of scope and would need a queue.

## Scope & phasing

Single implementation plan, in this order:

1. Regression tests for `submit`.
2. Extract `services/matchService.js`; `submit` delegates.
3. `utils/profileToText.js` and its tests.
4. `Candidate` columns and the table-ensure SQL.
5. `runCandidateMatch`; ingest ownership validation and background dispatch.
6. `POST /api/extension/candidates/:id/match`.
7. Fourth source in `candidateFiltering`.
8. `CandidateTable` badges, filter, and attach-job modal.
9. Update `extension/README.md` — remove the Phase 2 limits that no longer apply.
