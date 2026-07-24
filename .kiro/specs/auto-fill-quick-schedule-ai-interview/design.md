# Design: Auto-Fill Quick Schedule AI Interview

## Overview

Three files are modified in a coordinated change: the backend controller enriches the candidate-filtering API response with filename metadata, and the frontend consumes that metadata to display stored document names as read-only references instead of upload areas — while still supporting manual file upload when no candidate is pre-selected.

---

## Architecture

```
GET /api/candidate-filtering
        │
        ▼
matchingController.candidateFiltering()
  ├── fetch ApiResponse rows (existing)
  ├── collect resumeIds + jobDescriptionIds → Op.in batch queries
  ├── build resumeMap: id → { id, filename }
  ├── build jdMap:     id → { id, filename }
  └── enrich each enrichedResponse entry:
        resumeId     → resumeMap[resumeId]     || raw id
        jobDescriptionId → jdMap[jobDescriptionId] || raw id

        ▼
ScheduleTestForm (React)
  useEffect → GET /api/candidate-filtering
    map response → existingCandidates[]
      each entry carries: resumeId, jobDescriptionId,
                          resumeFilename, jdFilename

  handleSelectCandidate(e)
    → setSelected({ resumeId, jobDescriptionId,
                    resumeFilename, jdFilename })

  render Documents section (always visible)
    if selected:
      <FileUploadArea disabled referenceFilename={resumeFilename} />
      <FileUploadArea disabled referenceFilename={jdFilename} />
    else:
      <FileUploadArea />   ← current upload behaviour
```

---

## Component Changes

### `matchingController.js` — `candidateFiltering`

Current flow fetches no filename data. New flow adds two batch lookups after the existing `enrichedResponses` assembly:

```javascript
// 1. Collect unique IDs
const resumeIds = [...new Set(
  responses.map(r => r.resumeId).filter(Boolean)
)];
const jdIds = [...new Set(
  responses.map(r => r.jobDescriptionId).filter(Boolean)
)];

// 2. Batch queries
const resumeRows = await Resume.findAll({
  where: { id: { [Op.in]: resumeIds } },
  attributes: ['id', 'filename'],
});
const jdRows = await JobDescription.findAll({
  where: { id: { [Op.in]: jdIds } },
  attributes: ['id', 'filename'],
});

// 3. Build lookup maps
const resumeMap = Object.fromEntries(resumeRows.map(r => [r.id, { id: r.id, filename: r.filename }]));
const jdMap    = Object.fromEntries(jdRows.map(j => [j.id, { id: j.id, filename: j.filename }]));

// 4. Enrich each response entry
const enrichedResponses = responses.map(candidate => {
  const plain = candidate.get({ plain: true });
  return {
    ...plain,
    source: 'match',
    resumeId:         resumeMap[plain.resumeId]         || plain.resumeId,
    jobDescriptionId: jdMap[plain.jobDescriptionId]     || plain.jobDescriptionId,
    testScore:        testScores.find(ts => ts.candidateEmail === plain.matchingResult?.[0]?.["Resume Data"]?.email) || null,
    assessmentSession:sessions.find(s  => s.candidateEmail  === plain.matchingResult?.[0]?.["Resume Data"]?.email) || null,
  };
});
```

The `seenEmails`, `scheduledCandidates`, and final `res.json` are unchanged.

---

### `ScheduleTestForm.jsx`

#### `selected` state shape

```javascript
// Before
const [selected, setSelected] = useState(null); // { resumeId, jobDescriptionId }

// After
const [selected, setSelected] = useState(null); // { resumeId, jobDescriptionId, resumeFilename, jdFilename }
```

#### `useEffect` — mapping candidates

Add two fields to the mapping object:

```javascript
const resumeFilename =
  c.resumeId?.filename ||
  (typeof c.resumeId === 'string' ? null : null) ||
  null;
const jdFilename =
  c.jobDescriptionId?.filename ||
  (typeof c.jobDescriptionId === 'string' ? null : null) ||
  null;

return {
  key: c.id || c._id,
  name: rd.name || rd.email || 'Candidate',
  email: rd.email || '',
  jobTitle: rd['Job Title'] || c.jobDescriptionId?.title || '',
  resumeId,
  jobDescriptionId,
  resumeFilename,
  jdFilename,
};
```

> Note: `c.id` is used instead of `c._id` because Sequelize returns `id` (UUID primary key), not `_id`.

#### `handleSelectCandidate`

```javascript
setSelected({
  resumeId: c.resumeId,
  jobDescriptionId: c.jobDescriptionId,
  resumeFilename: c.resumeFilename || null,
  jdFilename: c.jdFilename || null,
});
```

#### Documents section — always rendered

Remove the `{!selected && (...)}` conditional wrapper. Pass `disabled` and `referenceFilename` when `selected` is truthy:

```jsx
<div className="form-section">
  <h3>Documents</h3>
  <div className="form-row">
    <FileUploadArea
      type="resume"
      label="Candidate Resume"
      file={files.resume}
      disabled={!!selected}
      referenceFilename={selected?.resumeFilename}
    />
    <FileUploadArea
      type="jobDescription"
      label="Job Description"
      file={files.jobDescription}
      disabled={!!selected}
      referenceFilename={selected?.jdFilename}
    />
  </div>
</div>
```

#### `FileUploadArea` component

```jsx
const FileUploadArea = ({ type, label, file, disabled, referenceFilename }) => (
  <div className="file-upload-section">
    <label className="file-upload-label">{label}</label>

    {disabled ? (
      <div className="file-upload-area disabled-state">
        <div className="document-reference-display">
          <CheckCircle className="w-5 h-5 text-green-500" />
          <span className="file-name">
            {referenceFilename || 'Stored document'}
          </span>
        </div>
      </div>
    ) : (
      <div
        className={`file-upload-area ${dragOver[type] ? 'drag-over' : ''} ${file ? 'has-file' : ''}`}
        onDragOver={(e) => handleDragOver(e, type)}
        onDragLeave={(e) => handleDragLeave(e, type)}
        onDrop={(e) => handleDrop(e, type)}
        onClick={() => type === 'resume' ? resumeInputRef.current?.click() : jdInputRef.current?.click()}
      >
        {/* existing file / placeholder JSX unchanged */}
      </div>
    )}

    {!disabled && (
      <input
        type="file"
        ref={type === 'resume' ? resumeInputRef : jdInputRef}
        accept=".pdf"
        style={{ display: 'none' }}
        onChange={(e) => handleFileUpload(type, Array.from(e.target.files))}
      />
    )}
  </div>
);
```

---

### `ScheduleTestForm.css`

```css
/* Disabled upload area — used when a stored document is referenced */
.file-upload-area.disabled-state {
  border-color: #a7f3d0;
  background-color: #f0fdf4;
  cursor: default;
  opacity: 0.85;
  pointer-events: none;
}

/* Filename reference tile shown inside a disabled upload area */
.document-reference-display {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-radius: 6px;
  background-color: #d1fae5;
  border: 1px solid #6ee7b7;
  max-width: 100%;
}

.document-reference-display .file-name {
  font-weight: 500;
  color: #065f46;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 200px;
}
```

---

## Data Flow Summary

| Step | Actor | Action |
|------|-------|--------|
| 1 | Backend | Batch-query Resume + JD rows by collected IDs |
| 2 | Backend | Replace raw IDs with `{ id, filename }` objects in response |
| 3 | Frontend | Map API response to include `resumeFilename` + `jdFilename` |
| 4 | Frontend | On candidate select, store filenames in `selected` state |
| 5 | Frontend | Render Documents section always; pass `disabled` + `referenceFilename` |
| 6 | Frontend | `FileUploadArea` renders reference tile when `disabled=true` |
| 7 | CSS | `.disabled-state` + `.document-reference-display` style the tile |
