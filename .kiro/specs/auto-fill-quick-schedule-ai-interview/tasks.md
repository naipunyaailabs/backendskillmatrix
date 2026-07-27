# Implementation Plan: Auto-Fill Quick Schedule AI Interview

## Overview

Enrich the `/api/candidate-filtering` response with filename metadata for stored resume and JD documents, then consume that data in `ScheduleTestForm` to display document reference tiles (instead of upload areas) whenever an existing candidate is pre-selected. Three files are modified: `matchingController.js`, `ScheduleTestForm.jsx`, and `ScheduleTestForm.css`.

---

## Tasks

- [ ] 1. Backend — Enrich candidateFiltering with filename metadata
  - [ ] 1.1 Add batch Resume and JobDescription queries to `candidateFiltering` in `matchingController.js`
    - After the existing `responses` fetch, collect all unique `resumeId` and `jobDescriptionId` values from the array using `map` + `filter(Boolean)` + `new Set()`
    - Run `Resume.findAll({ where: { id: { [Op.in]: resumeIds } }, attributes: ['id', 'filename'] })` and the equivalent for `JobDescription`
    - Build two lookup maps: `resumeMap` keyed by `id`, `jdMap` keyed by `id`, each value being `{ id, filename }`
    - _Requirements: 1.1_

  - [ ] 1.2 Replace raw IDs with enriched objects in the `enrichedResponses` mapping
    - Inside the `.map(candidate => ...)` call that builds `enrichedResponses`, use `resumeMap[plain.resumeId] || plain.resumeId` and `jdMap[plain.jobDescriptionId] || plain.jobDescriptionId` to populate the two fields
    - Keep all other fields (`source`, `testScore`, `assessmentSession`) unchanged
    - Do not modify the `scheduledCandidates` block or the final `res.json` call
    - _Requirements: 1.2, 1.3, 1.4, 1.5_

- [ ] 2. Checkpoint — Verify backend enrichment
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 3. Frontend — Extend selected state and candidate mapping
  - [ ] 3.1 Add `resumeFilename` and `jdFilename` fields to the `existingCandidates` mapping in the `useEffect` of `ScheduleTestForm.jsx`
    - Read `c.resumeId?.filename` (populated object from enriched API) and `c.jobDescriptionId?.filename` for each candidate
    - Also keep reading `c.resumeId?._id || (typeof c.resumeId === 'string' ? c.resumeId : null)` for the ID extraction — use `c.id` as the `key` field (Sequelize returns `id`, not `_id`), with `c._id` as fallback
    - Include `resumeFilename` and `jdFilename` in the returned candidate object
    - _Requirements: 2.3_

  - [ ] 3.2 Update `handleSelectCandidate` to store `resumeFilename` and `jdFilename` in `selected` state
    - Change `setSelected({ resumeId: c.resumeId, jobDescriptionId: c.jobDescriptionId })` to also include `resumeFilename: c.resumeFilename || null` and `jdFilename: c.jdFilename || null`
    - Update the `selected` state comment to reflect the new shape: `{ resumeId, jobDescriptionId, resumeFilename, jdFilename }`
    - _Requirements: 2.1, 2.2_

- [ ] 4. Frontend — Update FileUploadArea and Documents section
  - [ ] 4.1 Add `disabled` and `referenceFilename` props to `FileUploadArea` in `ScheduleTestForm.jsx`
    - Destructure `disabled` and `referenceFilename` from the component's props alongside the existing `type`, `label`, `file`
    - When `disabled` is `true`, render a `<div className="file-upload-area disabled-state">` containing a `<div className="document-reference-display">` with a `<CheckCircle>` icon and the `referenceFilename` (fallback to `'Stored document'`)
    - When `disabled` is `false` or omitted, render exactly the existing drag-and-drop upload area JSX unchanged
    - Suppress the hidden `<input type="file">` element when `disabled` is `true` (wrap it in `{!disabled && (...)}`)
    - _Requirements: 4.1, 4.2, 4.3, 4.4_

  - [ ] 4.2 Remove the `{!selected && (...)}` conditional and always render the Documents section
    - Delete the `{!selected && (` opening and the matching `)}` closing that wrap the Documents `<div className="form-section">`
    - Pass `disabled={!!selected}` and `referenceFilename={selected?.resumeFilename}` to the resume `FileUploadArea`
    - Pass `disabled={!!selected}` and `referenceFilename={selected?.jdFilename}` to the job description `FileUploadArea`
    - _Requirements: 3.1, 3.2, 3.3_

- [ ] 5. Checkpoint — Verify frontend rendering
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 6. CSS — Add disabled-state and document-reference-display styles
  - [ ] 6.1 Add `.file-upload-area.disabled-state` and `.document-reference-display` rules to `ScheduleTestForm.css`
    - `.file-upload-area.disabled-state`: green-tinted border (`#a7f3d0`), light green background (`#f0fdf4`), `cursor: default`, `opacity: 0.85`, `pointer-events: none`
    - `.document-reference-display`: flex row, `gap: 10px`, green background tile (`#d1fae5`), `border: 1px solid #6ee7b7`, `border-radius: 6px`, `padding: 8px 12px`
    - `.document-reference-display .file-name`: dark green text (`#065f46`), `font-weight: 500`, `overflow: hidden`, `text-overflow: ellipsis`, `white-space: nowrap`, `max-width: 200px`
    - _Requirements: 5.1, 5.2_

- [ ] 7. Final checkpoint — Verify all changes together
  - Ensure all tests pass, ask the user if questions arise.

---

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP (none in this plan — no PBT properties defined)
- The backend changes are backward-compatible: if no Resume/JD row is found, the raw ID string is preserved
- The `key` field fix (`c.id` over `c._id`) in task 3.1 also corrects an existing bug where Sequelize UUIDs were being mapped as `null`
- All three files are in separate tasks so they can be reviewed independently

---

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["3.1", "6.1"] },
    { "id": 3, "tasks": ["3.2"] },
    { "id": 4, "tasks": ["4.1"] },
    { "id": 5, "tasks": ["4.2"] }
  ]
}
```
