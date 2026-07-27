# Requirements: Auto-Fill Quick Schedule AI Interview

## Overview

When a user selects an existing candidate from the "Quick Schedule" dropdown in `ScheduleTestForm`, the Documents section should display the candidate's already-stored resume and job description filenames as read-only references instead of hiding or requiring new file uploads. This requires the backend to populate filename metadata for `resumeId` and `jobDescriptionId` on the `/api/candidate-filtering` response, and the frontend to consume and display those filenames.

---

## Requirements

### 1. Backend — Enrich candidate-filtering response with filename metadata

**1.1** The `candidateFiltering` controller function in `matchingController.js` MUST collect all unique `resumeId` and `jobDescriptionId` values from the `ApiResponse` records in a single batch query using `Op.in`, rather than per-row lookups.

**1.2** After the batch query, each `ApiResponse` entry in the enriched response MUST have its `resumeId` replaced with an object `{ id, filename }` (from the `Resume` model) when a matching Resume record exists.

**1.3** After the batch query, each `ApiResponse` entry in the enriched response MUST have its `jobDescriptionId` replaced with an object `{ id, filename }` (from the `JobDescription` model) when a matching JobDescription record exists.

**1.4** If no matching `Resume` or `JobDescription` row is found for a given ID, the field MUST remain as the raw ID string (no null injection, backward-compatible).

**1.5** The enrichment MUST NOT affect `scheduledCandidates` entries already assembled by `makeCandidate` — those already carry the correct shape.

---

### 2. Frontend — Extend selected state to carry filenames

**2.1** The `selected` state in `ScheduleTestForm` MUST be extended from `{ resumeId, jobDescriptionId }` to `{ resumeId, jobDescriptionId, resumeFilename, jdFilename }`.

**2.2** The `handleSelectCandidate` handler MUST extract `resumeFilename` and `jdFilename` from the enriched API response data (via the mapped candidate list) and store them in `selected` when a candidate is chosen.

**2.3** The `existingCandidates` list mapping in the `useEffect` MUST forward `resumeFilename` and `jdFilename` from the API response so `handleSelectCandidate` can read them.

---

### 3. Frontend — Always show the Documents section

**3.1** The `{!selected && (...)}` conditional that currently wraps the Documents `<div className="form-section">` MUST be removed so the section is always rendered.

**3.2** When `selected` is set (a candidate is chosen), the Documents section MUST remain visible and display document reference tiles instead of upload areas.

**3.3** When `selected` is null (manual entry mode), the Documents section MUST show the existing file-upload areas unchanged.

---

### 4. Frontend — FileUploadArea disabled/reference mode

**4.1** The `FileUploadArea` component MUST accept a `disabled` boolean prop.

**4.2** When `disabled` is `true`, the upload area MUST be replaced by a `.document-reference-display` element that shows the document filename (passed via a new `referenceFilename` prop).

**4.3** When `disabled` is `true`, the `onClick`, `onDragOver`, `onDragLeave`, and `onDrop` handlers MUST be suppressed so no file-picker or drag interaction is possible.

**4.4** When `disabled` is `false` or omitted, `FileUploadArea` MUST behave exactly as it does today (no regression).

---

### 5. CSS — Disabled state and document reference display styles

**5.1** A `.disabled-state` class MUST be added to `ScheduleTestForm.css` that visually distinguishes the upload area when a stored document is referenced (e.g., muted border, reduced opacity or alternative background).

**5.2** A `.document-reference-display` class MUST be added that styles the filename reference tile (icon + filename text, clearly non-interactive).
