# Candidate Capture Browser Extension — Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a Chromium (Chrome + Edge) MV3 extension that captures candidate profiles from LinkedIn, Naukri (DOM scrape) and dropped PDF/Word files into a review panel, then persists them to a new SkillMatrix talent-pool endpoint (optional job tag; no match run yet).

**Architecture:** New `backendskillmatrix/extension/` MV3 extension (no bundler — pure UMD JS libs shared between the extension runtime and Node tests). New backend surface is fully isolated under an `/api/extension/*` Express router guarded by a **Bearer-token** middleware (existing web auth is cookie-only and stays untouched). Capture normalizes to one `parsedData` shape, stored as a new `Candidate` Sequelize row with a dedupe hash.

**Tech Stack:** Node.js + Express + Sequelize (MSSQL/tedious) backend; `jsonwebtoken`, `bcrypt`; vanilla JS/HTML/CSS extension (Manifest V3, `sidePanel`); tests via Node's built-in `node:test` + `node:assert/strict`, plus `jsdom` for DOM scraper tests.

## Global Constraints

- Existing web auth is **cookie-only** (`authenticateJWT` reads `req.cookies.token`). Do **NOT** modify `/login`, `authenticateJWT`, or any existing route. All extension backend code lives under `/api/extension/*` with its own Bearer middleware.
- JWT: signed with `process.env.JWT_SECRET`, payload `{ id, isAdmin, email }`, `expiresIn: '1h'` (mirror `controllers/authController.js`).
- MSSQL: `sequelize.sync()` is broken on this project. Create tables with raw `IF OBJECT_ID('<T>','U') IS NULL CREATE TABLE ...` (mirror `server.js:7600`).
- Backend default port: `5000` (`process.env.PORT || 5000`). Extension default API base URL: `http://localhost:5000`, overridable in the popup settings.
- Sequelize JSON columns are auto-parsed on read by a global hook in `models/sequelize/index.js` — store `parsedData` as a JS object; it comes back as an object.
- Browsers: Chromium (Chrome + Edge) only. One MV3 build. No Firefox, no bundler, no framework.
- Tests must be runnable with `node --test`. Pure functions only in the test path (no DB, no live network).
- Commit after every task with the message shown in that task's final step.

## File Structure

**Backend (in `backendskillmatrix/`):**
- `models/sequelize/candidate.js` — new `Candidate` model (create)
- `models/sequelize/index.js` — register `Candidate` + associations (modify)
- `middleware/extensionAuth.js` — `extractBearerToken` + `authenticateExtension` (create)
- `utils/candidateIngest.js` — `candidateDedupeHash` + `validateIngestPayload` (create)
- `controllers/extensionController.js` — login, jobs list, ingest, list (create)
- `routes/extensionRoutes.js` — `/api/extension/*` router + table ensure (create)
- `server.js` — mount `extensionRoutes` (modify, one line near other `app.use('/api', ...)`)
- `tests/unit/extensionAuth.test.js`, `tests/unit/candidateIngest.test.js` (create)

**Extension (in `backendskillmatrix/extension/`):**
- `package.json` — dev-only, `jsdom` + test script (create)
- `manifest.json` — MV3 (create)
- `src/lib/normalize.js` — `resumeDataToParsedData` (UMD, create)
- `src/lib/linkedin.js` — `parseLinkedInProfile` (UMD, create)
- `src/lib/naukri.js` — `parseNaukriProfile` (UMD, create)
- `src/background.js` — service worker: auth store + API client + message router (create)
- `src/content/linkedin.js`, `src/content/naukri.js`, `src/content/dropzone.js` — inject button / drop dock (create)
- `src/panel/panel.html`, `src/panel/panel.js`, `src/panel/panel.css` — review panel (create)
- `src/popup/popup.html`, `src/popup/popup.js` — login + settings (create)
- `tests/normalize.test.js`, `tests/linkedin.test.js`, `tests/naukri.test.js` (create)
- `icons/` — 16/48/128 px PNG placeholders (create)

---

## Task 1: Bearer auth middleware + extension login helper

**Files:**
- Create: `backendskillmatrix/middleware/extensionAuth.js`
- Create: `backendskillmatrix/tests/unit/extensionAuth.test.js`

**Interfaces:**
- Produces: `extractBearerToken(authHeader: string|undefined): string|null` and `authenticateExtension(req, res, next)` (Express middleware; sets `req.user = { id, isAdmin, email }` or responds 401/403).

- [ ] **Step 1: Write the failing test**

```javascript
// backendskillmatrix/tests/unit/extensionAuth.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { extractBearerToken } = require('../../middleware/extensionAuth');

test('extractBearerToken pulls the token out of a Bearer header', () => {
  assert.equal(extractBearerToken('Bearer abc.def.ghi'), 'abc.def.ghi');
});

test('extractBearerToken is case-insensitive on the scheme', () => {
  assert.equal(extractBearerToken('bearer xyz'), 'xyz');
});

test('extractBearerToken returns null for missing or malformed headers', () => {
  assert.equal(extractBearerToken(undefined), null);
  assert.equal(extractBearerToken(''), null);
  assert.equal(extractBearerToken('Basic abc'), null);
  assert.equal(extractBearerToken('Bearer'), null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/unit/extensionAuth.test.js`
Expected: FAIL — `Cannot find module '../../middleware/extensionAuth'`

- [ ] **Step 3: Write minimal implementation**

```javascript
// backendskillmatrix/middleware/extensionAuth.js
const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET;

function extractBearerToken(authHeader) {
  if (typeof authHeader !== 'string') return null;
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2) return null;
  if (parts[0].toLowerCase() !== 'bearer') return null;
  return parts[1] || null;
}

function authenticateExtension(req, res, next) {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) return res.status(401).json({ message: 'Access denied. No token provided.' });
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ message: 'Invalid token.' });
    req.user = user;
    next();
  });
}

module.exports = { extractBearerToken, authenticateExtension };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/unit/extensionAuth.test.js`
Expected: PASS — 3 tests pass

- [ ] **Step 5: Commit**

```bash
git add backendskillmatrix/middleware/extensionAuth.js backendskillmatrix/tests/unit/extensionAuth.test.js
git commit -m "feat(extension): bearer-token auth middleware for extension routes"
```

---

## Task 2: Candidate model + associations

**Files:**
- Create: `backendskillmatrix/models/sequelize/candidate.js`
- Modify: `backendskillmatrix/models/sequelize/index.js` (add require, associations, export)

**Interfaces:**
- Produces: `Candidate` Sequelize model with attributes `id, userId, name, email, phone, source, sourceUrl, jobDescriptionId, parsedData, resumeId, dedupeHash` + timestamps. Exported from `models/sequelize/index.js`.

**No unit test:** this is DB-model wiring; the repo does not unit-test models (no DB harness). It is exercised by Task 4's manual verification. Keep this task glue-only.

- [ ] **Step 1: Create the model**

```javascript
// backendskillmatrix/models/sequelize/candidate.js
const { DataTypes } = require('sequelize');

module.exports = (sequelize) => {
  const Candidate = sequelize.define(
    'Candidate',
    {
      id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
      userId: { type: DataTypes.UUID, allowNull: false },
      name: { type: DataTypes.STRING },
      email: { type: DataTypes.STRING },
      phone: { type: DataTypes.STRING },
      source: { type: DataTypes.STRING },        // linkedin | naukri | pdf | docx
      sourceUrl: { type: DataTypes.STRING(1024) },
      jobDescriptionId: { type: DataTypes.UUID, allowNull: true },
      resumeId: { type: DataTypes.UUID, allowNull: true },
      parsedData: {
        type: DataTypes.JSON,
        get() {
          const v = this.getDataValue('parsedData');
          if (typeof v === 'string') { try { return JSON.parse(v); } catch (_) { return v; } }
          return v;
        },
      },
      dedupeHash: { type: DataTypes.STRING },
    },
    { tableName: 'Candidates', timestamps: true, indexes: [{ unique: true, fields: ['dedupeHash'] }] }
  );
  return Candidate;
};
```

- [ ] **Step 2: Register the model in `index.js`**

In `backendskillmatrix/models/sequelize/index.js`, add the require alongside the other model requires (after line 24, the `VoiceAnswer` require):

```javascript
const Candidate = require('./candidate')(sequelize);
```

Add associations in the `// ---- User (parent of most entities) ----` block:

```javascript
User.hasMany(Candidate, { foreignKey: 'userId' });
Candidate.belongsTo(User, { foreignKey: 'userId' });
```

Add `Candidate,` to the `module.exports = { ... }` object.

- [ ] **Step 3: Verify the module loads without a syntax error**

Run: `node -e "require('dotenv').config(); const m = require('./models/sequelize'); console.log(typeof m.Candidate)"`
Expected: prints `function` (the model class) with no throw. (A DB connection error from `config/database` is acceptable here as long as the require resolves the `Candidate` export; if it errors on connection, instead run `node --check models/sequelize/candidate.js` and confirm the export line was added.)

- [ ] **Step 4: Commit**

```bash
git add backendskillmatrix/models/sequelize/candidate.js backendskillmatrix/models/sequelize/index.js
git commit -m "feat(extension): Candidate pool model + user association"
```

---

## Task 3: Ingest pure helpers (dedupe hash + payload validation)

**Files:**
- Create: `backendskillmatrix/utils/candidateIngest.js`
- Create: `backendskillmatrix/tests/unit/candidateIngest.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `candidateDedupeHash(userId: string, ids: { email?, phone?, sourceUrl?, name? }): string` — 64-char sha256 hex. Normalizes email (trim+lowercase) and phone (digits only), picks the first non-empty of `[emailNorm, phoneNorm, sourceUrl, name]` as the identity key, hashes `` `${userId}:${key}` ``. Throws `Error('no identifier')` if all are empty.
  - `validateIngestPayload(body: object): { ok: boolean, errors: string[], value?: { source, sourceUrl, jobDescriptionId, parsedData } }` — requires `parsedData` with at least one of `name`/`email`; `source` must be one of `linkedin|naukri|pdf|docx`; coerces `parsedData.skills` to a string array; passes through `jobDescriptionId` only if a non-empty string.

- [ ] **Step 1: Write the failing test**

```javascript
// backendskillmatrix/tests/unit/candidateIngest.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { candidateDedupeHash, validateIngestPayload } = require('../../utils/candidateIngest');

test('dedupeHash is stable for the same identity, ignoring email case/whitespace', () => {
  const a = candidateDedupeHash('u1', { email: 'Jane@Foo.com ' });
  const b = candidateDedupeHash('u1', { email: 'jane@foo.com' });
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{64}$/);
});

test('dedupeHash differs across users and across identities', () => {
  assert.notEqual(candidateDedupeHash('u1', { email: 'a@b.com' }), candidateDedupeHash('u2', { email: 'a@b.com' }));
  assert.notEqual(candidateDedupeHash('u1', { email: 'a@b.com' }), candidateDedupeHash('u1', { email: 'c@d.com' }));
});

test('dedupeHash falls back email -> phone -> sourceUrl -> name', () => {
  const byPhone = candidateDedupeHash('u1', { phone: '(98) 765-43210' });
  const byPhone2 = candidateDedupeHash('u1', { phone: '9876543210' });
  assert.equal(byPhone, byPhone2);
  assert.doesNotThrow(() => candidateDedupeHash('u1', { name: 'Only Name' }));
});

test('dedupeHash throws when no identifier is present', () => {
  assert.throws(() => candidateDedupeHash('u1', {}), /no identifier/);
});

test('validateIngestPayload rejects an unknown source', () => {
  const r = validateIngestPayload({ source: 'twitter', parsedData: { name: 'X' } });
  assert.equal(r.ok, false);
  assert.ok(r.errors.some((e) => /source/i.test(e)));
});

test('validateIngestPayload rejects parsedData with neither name nor email', () => {
  const r = validateIngestPayload({ source: 'pdf', parsedData: { phone: '123' } });
  assert.equal(r.ok, false);
});

test('validateIngestPayload accepts a good payload and coerces skills to an array', () => {
  const r = validateIngestPayload({
    source: 'linkedin',
    sourceUrl: 'https://www.linkedin.com/in/jane',
    jobDescriptionId: '  ',
    parsedData: { name: 'Jane', email: 'jane@foo.com', skills: 'React, Node' },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(r.value.parsedData.skills, ['React', 'Node']);
  assert.equal(r.value.jobDescriptionId, null); // whitespace-only dropped
  assert.equal(r.value.source, 'linkedin');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/unit/candidateIngest.test.js`
Expected: FAIL — `Cannot find module '../../utils/candidateIngest'`

- [ ] **Step 3: Write minimal implementation**

```javascript
// backendskillmatrix/utils/candidateIngest.js
const crypto = require('crypto');

const ALLOWED_SOURCES = ['linkedin', 'naukri', 'pdf', 'docx'];

function candidateDedupeHash(userId, ids = {}) {
  const emailNorm = (ids.email || '').trim().toLowerCase();
  const phoneNorm = (ids.phone || '').replace(/\D/g, '');
  const url = (ids.sourceUrl || '').trim();
  const name = (ids.name || '').trim().toLowerCase();
  const key = emailNorm || phoneNorm || url || name;
  if (!key) throw new Error('no identifier');
  return crypto.createHash('sha256').update(`${userId}:${key}`).digest('hex');
}

function toStringArray(v) {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string') return v.split(',').map((x) => x.trim()).filter(Boolean);
  return [];
}

function validateIngestPayload(body) {
  const errors = [];
  const source = body && body.source;
  const parsedData = body && body.parsedData;

  if (!ALLOWED_SOURCES.includes(source)) errors.push(`source must be one of ${ALLOWED_SOURCES.join(', ')}`);
  if (!parsedData || typeof parsedData !== 'object') {
    errors.push('parsedData object is required');
    return { ok: false, errors };
  }
  const hasName = typeof parsedData.name === 'string' && parsedData.name.trim();
  const hasEmail = typeof parsedData.email === 'string' && parsedData.email.trim();
  if (!hasName && !hasEmail) errors.push('parsedData must include at least a name or an email');

  if (errors.length) return { ok: false, errors };

  const jd = typeof body.jobDescriptionId === 'string' && body.jobDescriptionId.trim()
    ? body.jobDescriptionId.trim()
    : null;

  const cleaned = { ...parsedData, source, skills: toStringArray(parsedData.skills) };

  return {
    ok: true,
    errors: [],
    value: {
      source,
      sourceUrl: typeof body.sourceUrl === 'string' ? body.sourceUrl.trim() : (parsedData.sourceUrl || ''),
      jobDescriptionId: jd,
      parsedData: cleaned,
    },
  };
}

module.exports = { candidateDedupeHash, validateIngestPayload, ALLOWED_SOURCES };
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/unit/candidateIngest.test.js`
Expected: PASS — all tests pass

- [ ] **Step 5: Commit**

```bash
git add backendskillmatrix/utils/candidateIngest.js backendskillmatrix/tests/unit/candidateIngest.test.js
git commit -m "feat(extension): pure dedupe-hash + ingest-payload validation helpers"
```

---

## Task 4: Extension controller + router + server mount

**Files:**
- Create: `backendskillmatrix/controllers/extensionController.js`
- Create: `backendskillmatrix/routes/extensionRoutes.js`
- Modify: `backendskillmatrix/server.js` (mount router + one-time table ensure)

**Interfaces:**
- Consumes: `authenticateExtension` (Task 1), `Candidate` (Task 2), `candidateDedupeHash` + `validateIngestPayload` (Task 3), existing `User`, `JobDescription`, `Resume` models, `calculateHash` (`utils/hash`), `storageService` (`utils/storage`).
- Produces these endpoints, all JSON:
  - `POST /api/extension/login` — body `{ email, password }` → `200 { token, user }` or `400 { message }`.
  - `GET /api/extension/jobs` (Bearer) → `200 [{ id, title }]` (the caller's job descriptions).
  - `POST /api/extension/candidates` (Bearer) — accepts JSON body `{ source, sourceUrl?, jobDescriptionId?, parsedData }` **or** multipart with a `resume` file plus a `parsedData` JSON string field. → `200 { candidate, updated: boolean }` or `400 { errors }`.
  - `GET /api/extension/candidates` (Bearer) → `200 [{ id, name, email, source, jobDescriptionId, createdAt }]` (the caller's pool, newest first).

**No automated test** (touches DB + storage; repo has no DB test harness). Verified by the manual curl checklist in Step 5. The logic-heavy parts are already unit-tested in Tasks 1 and 3.

- [ ] **Step 1: Create the controller**

```javascript
// backendskillmatrix/controllers/extensionController.js
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { User, JobDescription, Resume, Candidate } = require('../models/sequelize');
const { calculateHash } = require('../utils/hash');
const { storageService } = require('../utils/storage');
const { candidateDedupeHash, validateIngestPayload } = require('../utils/candidateIngest');

const JWT_SECRET = process.env.JWT_SECRET;

exports.login = async (req, res) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ message: 'Email and password are required.' });
    const user = await User.findOne({ where: { email } });
    if (!user) return res.status(400).json({ message: 'Invalid email or password.' });
    const ok = await bcrypt.compare(password, user.password);
    if (!ok) return res.status(400).json({ message: 'Invalid email or password.' });
    const token = jwt.sign({ id: user.id, isAdmin: user.isAdmin, email: user.email }, JWT_SECRET, { expiresIn: '1h' });
    res.status(200).json({
      token,
      user: { id: user.id, email: user.email, fullName: user.fullName, isAdmin: user.isAdmin },
    });
  } catch (error) {
    console.error('[extension] login error:', error.message);
    res.status(500).json({ message: 'Server error.' });
  }
};

exports.listJobs = async (req, res) => {
  try {
    const jds = await JobDescription.findAll({
      where: { userId: req.user.id },
      order: [['uploadedAt', 'DESC']],
      attributes: ['id', 'title'],
    });
    res.status(200).json(jds.map((jd) => ({ id: jd.id, title: jd.title })));
  } catch (error) {
    console.error('[extension] listJobs error:', error.message);
    res.status(500).json({ error: 'Failed to fetch jobs' });
  }
};

exports.ingest = async (req, res) => {
  try {
    // Body arrives either as JSON (scrape path) or multipart (file path).
    // For multipart, parsedData is a JSON string field and the file is `resume`.
    let body = req.body || {};
    if (typeof body.parsedData === 'string') {
      try { body.parsedData = JSON.parse(body.parsedData); } catch (_) { /* leave as-is; validation will reject */ }
    }

    const check = validateIngestPayload(body);
    if (!check.ok) return res.status(400).json({ errors: check.errors });
    const { source, sourceUrl, jobDescriptionId, parsedData } = check.value;

    // Optional resume file -> store in blob storage + Resume row (mirrors matchingController).
    let resumeId = null;
    if (req.file && req.file.buffer) {
      const resumeHash = calculateHash(req.file.buffer);
      let resumeDoc = await Resume.findOne({ where: { hash: resumeHash } });
      if (!resumeDoc) {
        const key = `resumes/${Date.now()}_${req.file.originalname}`;
        await storageService.upload(key, req.file.buffer, req.file.mimetype || 'application/pdf');
        resumeDoc = await Resume.create({
          title: req.file.originalname, s3Key: key, filename: req.file.originalname,
          hash: resumeHash, userId: req.user.id,
        });
      }
      resumeId = resumeDoc.id;
    }

    const dedupeHash = candidateDedupeHash(req.user.id, {
      email: parsedData.email, phone: parsedData.phone, sourceUrl, name: parsedData.name,
    });

    const existing = await Candidate.findOne({ where: { dedupeHash } });
    if (existing) {
      await existing.update({
        name: parsedData.name || existing.name,
        email: parsedData.email || existing.email,
        phone: parsedData.phone || existing.phone,
        source, sourceUrl, jobDescriptionId, parsedData,
        resumeId: resumeId || existing.resumeId,
      });
      return res.status(200).json({ candidate: existing, updated: true });
    }

    const candidate = await Candidate.create({
      userId: req.user.id,
      name: parsedData.name || '', email: parsedData.email || '', phone: parsedData.phone || '',
      source, sourceUrl, jobDescriptionId, resumeId, parsedData, dedupeHash,
    });
    res.status(200).json({ candidate, updated: false });
  } catch (error) {
    console.error('[extension] ingest error:', error.message);
    res.status(500).json({ error: 'Failed to ingest candidate', details: error.message });
  }
};

exports.listCandidates = async (req, res) => {
  try {
    const rows = await Candidate.findAll({
      where: { userId: req.user.id },
      order: [['createdAt', 'DESC']],
      attributes: ['id', 'name', 'email', 'source', 'jobDescriptionId', 'createdAt'],
    });
    res.status(200).json(rows);
  } catch (error) {
    console.error('[extension] listCandidates error:', error.message);
    res.status(500).json({ error: 'Failed to fetch candidates' });
  }
};
```

- [ ] **Step 2: Create the router (with CORS for the extension origin + table ensure)**

```javascript
// backendskillmatrix/routes/extensionRoutes.js
const express = require('express');
const multer = require('multer');
const router = express.Router();
const controller = require('../controllers/extensionController');
const { authenticateExtension } = require('../middleware/extensionAuth');
const { sequelize } = require('../models/sequelize');

const upload = multer({ storage: multer.memoryStorage() });

// Ensure the Candidates table exists (sequelize.sync is broken for MSSQL — see server.js).
sequelize.query(`IF OBJECT_ID('Candidates', 'U') IS NULL
  CREATE TABLE Candidates (
    id CHAR(36) PRIMARY KEY DEFAULT NEWID(),
    userId CHAR(36) NOT NULL,
    name NVARCHAR(255),
    email NVARCHAR(255),
    phone NVARCHAR(64),
    source NVARCHAR(32),
    sourceUrl NVARCHAR(1024),
    jobDescriptionId CHAR(36) NULL,
    resumeId CHAR(36) NULL,
    parsedData NVARCHAR(MAX) DEFAULT '{}',
    dedupeHash NVARCHAR(128) UNIQUE,
    createdAt DATETIME2 DEFAULT GETDATE(),
    updatedAt DATETIME2 DEFAULT GETDATE()
  )`).catch((e) => console.error('Candidates table ensure error:', e.message));

// The extension calls from chrome-extension://<id>. Allow any origin here but note
// these endpoints are Bearer-guarded (no cookies), so permissive CORS is safe.
router.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

router.post('/login', controller.login);
router.get('/jobs', authenticateExtension, controller.listJobs);
router.post('/candidates', authenticateExtension, upload.single('resume'), controller.ingest);
router.get('/candidates', authenticateExtension, controller.listCandidates);

module.exports = router;
```

- [ ] **Step 3: Mount the router in `server.js`**

In `backendskillmatrix/server.js`, next to the other `app.use('/api', ...)` lines (around line 113–117), add:

```javascript
app.use('/api/extension', require('./routes/extensionRoutes'));
```

- [ ] **Step 4: Verify the server boots and modules resolve**

Run: `node --check routes/extensionRoutes.js && node --check controllers/extensionController.js`
Expected: no output, exit 0 (syntax OK).

- [ ] **Step 5: Manual endpoint verification**

Start the server (`npm run dev` in `backendskillmatrix`, requires the project `.env`). With a real recruiter account's credentials, run:

```bash
# 1) login -> capture token
TOKEN=$(curl -s -X POST http://localhost:5000/api/extension/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"YOUR_EMAIL","password":"YOUR_PASSWORD"}' | python -c "import sys,json;print(json.load(sys.stdin)['token'])")
echo "$TOKEN"

# 2) jobs list (expect a JSON array)
curl -s http://localhost:5000/api/extension/jobs -H "Authorization: Bearer $TOKEN"

# 3) ingest a scrape-style candidate (JSON)
curl -s -X POST http://localhost:5000/api/extension/candidates \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"source":"linkedin","sourceUrl":"https://www.linkedin.com/in/jane","parsedData":{"name":"Jane Test","email":"jane.test@example.com","skills":["React","Node"]}}'

# 4) same identity again -> expect {"updated":true}
curl -s -X POST http://localhost:5000/api/extension/candidates \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"source":"linkedin","sourceUrl":"https://www.linkedin.com/in/jane","parsedData":{"name":"Jane Test 2","email":"jane.test@example.com"}}'

# 5) list pool (expect Jane appears once)
curl -s http://localhost:5000/api/extension/candidates -H "Authorization: Bearer $TOKEN"
```

Expected: step 3 returns `"updated":false`; step 4 returns `"updated":true`; step 5 shows exactly one Jane row. A `401` means the Bearer header is missing; a `500` with a table error means the ensure query did not run (restart the server so the router module loads).

- [ ] **Step 6: Commit**

```bash
git add backendskillmatrix/controllers/extensionController.js backendskillmatrix/routes/extensionRoutes.js backendskillmatrix/server.js
git commit -m "feat(extension): /api/extension login, jobs, candidate ingest + list"
```

---

## Task 5: Extension scaffold — package.json, manifest, icons

**Files:**
- Create: `backendskillmatrix/extension/package.json`
- Create: `backendskillmatrix/extension/manifest.json`
- Create: `backendskillmatrix/extension/icons/icon16.png`, `icon48.png`, `icon128.png`

**Interfaces:**
- Produces: an installable (empty-behavior) MV3 extension shell and an `npm test` entry point that later tasks add tests to.

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "skillmatrix-extension",
  "version": "0.1.0",
  "private": true,
  "description": "SkillMatrix candidate capture browser extension (Chromium MV3)",
  "scripts": {
    "test": "node --test"
  },
  "devDependencies": {
    "jsdom": "^24.0.0"
  }
}
```

- [ ] **Step 2: Install the dev dependency**

Run: `cd backendskillmatrix/extension && npm install`
Expected: `jsdom` installed, `node_modules/` created.

- [ ] **Step 3: Create `manifest.json`**

```json
{
  "manifest_version": 3,
  "name": "SkillMatrix Candidate Capture",
  "version": "0.1.0",
  "description": "Capture candidate profiles from LinkedIn, Naukri, and PDF/Word files into SkillMatrix.",
  "permissions": ["storage", "activeTab", "scripting", "sidePanel"],
  "host_permissions": [
    "https://www.linkedin.com/*",
    "https://*.naukri.com/*",
    "http://localhost:5000/*"
  ],
  "background": { "service_worker": "src/background.js" },
  "action": { "default_popup": "src/popup/popup.html", "default_icon": "icons/icon48.png" },
  "side_panel": { "default_path": "src/panel/panel.html" },
  "icons": { "16": "icons/icon16.png", "48": "icons/icon48.png", "128": "icons/icon128.png" },
  "content_scripts": [
    {
      "matches": ["https://www.linkedin.com/in/*"],
      "js": ["src/lib/linkedin.js", "src/content/linkedin.js"]
    },
    {
      "matches": ["https://*.naukri.com/*"],
      "js": ["src/lib/naukri.js", "src/content/naukri.js"]
    },
    {
      "matches": ["<all_urls>"],
      "js": ["src/content/dropzone.js"]
    }
  ]
}
```

> Note: `<all_urls>` is required so the drop-zone dock is available on any page (e.g. a `file://` PDF tab). This is a broad permission; it is acceptable for an internal recruiter tool. If the API base URL is changed away from `http://localhost:5000` in settings, add that origin to `host_permissions` too (documented in Task 13).

- [ ] **Step 4: Create placeholder icons**

Generate three solid-color PNG placeholders (replace with real art later):

```bash
cd backendskillmatrix/extension && node -e "
const fs=require('fs');
// 1x1 blue PNG, base64 — browsers scale it; real icons come later.
const b64='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const buf=Buffer.from(b64,'base64');
fs.mkdirSync('icons',{recursive:true});
for (const s of [16,48,128]) fs.writeFileSync('icons/icon'+s+'.png', buf);
console.log('icons written');
"
```

Expected: prints `icons written`; three files exist under `icons/`.

- [ ] **Step 5: Commit**

```bash
git add backendskillmatrix/extension/package.json backendskillmatrix/extension/package-lock.json backendskillmatrix/extension/manifest.json backendskillmatrix/extension/icons
git commit -m "feat(extension): MV3 scaffold — manifest, package.json, placeholder icons"
```

---

## Task 6: `resumeDataToParsedData` normalizer (file path)

**Files:**
- Create: `backendskillmatrix/extension/src/lib/normalize.js`
- Create: `backendskillmatrix/extension/tests/normalize.test.js`

**Interfaces:**
- Produces (UMD — `module.exports` in Node, `self.SMX.normalize` in the browser):
  - `resumeDataToParsedData(resumeData: object, opts?: { source?: string, sourceUrl?: string }): parsedData` where `parsedData` is `{ name, email, phone, location, headline, totalExperienceYears, skills[], experience[{company,title,start,end,description}], education[{institution,degree,year}], source, sourceUrl, rawText }`.
- Maps the `skillmatrix-apis` `ResumeData` shape (`{ name, email, phone, skills[], experience[], education[], totalIndustrialExperienceYears }`; `experience` entries are `{ role, company, duration, responsibilities[] }`; `education` entries are strings).

- [ ] **Step 1: Write the failing test**

```javascript
// backendskillmatrix/extension/tests/normalize.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resumeDataToParsedData } = require('../src/lib/normalize.js');

test('maps resumeExtractor output to the parsedData shape', () => {
  const resumeData = {
    name: 'Asha Rao', email: 'asha@x.com', phone: '9876543210',
    skills: ['Python', 'SQL'],
    experience: [{ role: 'Data Analyst', company: 'Acme', duration: '2020 - 2023', responsibilities: ['Built dashboards'] }],
    education: ['B.Tech, CSE, 2019'],
    totalIndustrialExperienceYears: 3,
  };
  const p = resumeDataToParsedData(resumeData, { source: 'pdf' });
  assert.equal(p.name, 'Asha Rao');
  assert.equal(p.source, 'pdf');
  assert.equal(p.totalExperienceYears, 3);
  assert.deepEqual(p.skills, ['Python', 'SQL']);
  assert.equal(p.experience[0].company, 'Acme');
  assert.equal(p.experience[0].title, 'Data Analyst');
  assert.equal(p.experience[0].description, 'Built dashboards');
  assert.equal(p.education[0].institution, 'B.Tech, CSE, 2019');
  assert.equal(p.headline, 'Data Analyst'); // first experience title
});

test('tolerates missing/partial fields without throwing', () => {
  const p = resumeDataToParsedData({}, {});
  assert.equal(p.name, '');
  assert.deepEqual(p.skills, []);
  assert.deepEqual(p.experience, []);
  assert.equal(p.source, 'pdf');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backendskillmatrix/extension && node --test tests/normalize.test.js`
Expected: FAIL — cannot find module `../src/lib/normalize.js`

- [ ] **Step 3: Write minimal implementation**

```javascript
// backendskillmatrix/extension/src/lib/normalize.js
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else ((root.SMX = root.SMX || {}).normalize = factory());
})(typeof self !== 'undefined' ? self : this, function () {
  function asArray(v) { return Array.isArray(v) ? v : (v == null ? [] : [v]); }
  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

  function mapExperience(list) {
    return asArray(list).map((e) => {
      if (e && typeof e === 'object') {
        return {
          company: e.company || '',
          title: e.role || e.title || '',
          start: '', end: '',
          description: Array.isArray(e.responsibilities) ? e.responsibilities.join('; ')
            : (e.duration ? String(e.duration) : (e.description || '')),
        };
      }
      return { company: '', title: '', start: '', end: '', description: String(e || '') };
    });
  }

  function mapEducation(list) {
    return asArray(list).map((e) => {
      if (e && typeof e === 'object') return { institution: e.institution || e.school || '', degree: e.degree || '', year: e.year || '' };
      return { institution: String(e || ''), degree: '', year: '' };
    });
  }

  function resumeDataToParsedData(resumeData, opts) {
    const r = resumeData || {};
    const o = opts || {};
    const experience = mapExperience(r.experience);
    return {
      name: r.name || '',
      email: r.email || '',
      phone: r.phone || '',
      location: r.location || '',
      headline: experience.length ? experience[0].title : (r.headline || ''),
      totalExperienceYears: num(r.totalIndustrialExperienceYears != null ? r.totalIndustrialExperienceYears : r.totalExperienceYears),
      skills: asArray(r.skills).map((s) => String(s).trim()).filter(Boolean),
      experience,
      education: mapEducation(r.education),
      source: o.source || 'pdf',
      sourceUrl: o.sourceUrl || '',
      rawText: r.rawText || '',
    };
  }

  return { resumeDataToParsedData };
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backendskillmatrix/extension && node --test tests/normalize.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backendskillmatrix/extension/src/lib/normalize.js backendskillmatrix/extension/tests/normalize.test.js
git commit -m "feat(extension): resumeData -> parsedData normalizer"
```

---

## Task 7: LinkedIn scraper (`parseLinkedInProfile`)

**Files:**
- Create: `backendskillmatrix/extension/src/lib/linkedin.js`
- Create: `backendskillmatrix/extension/tests/linkedin.test.js`

**Interfaces:**
- Produces (UMD — `module.exports` in Node, `self.SMX.linkedin` in the browser):
  - `parseLinkedInProfile(doc: Document, opts?: { url?: string }): parsedData` producing the same `parsedData` shape as Task 6, with `source: 'linkedin'`.

> **Selector reality:** LinkedIn's DOM changes and is obfuscated. This task codes against **stable-ish** hooks (`h1` for name, `.text-body-medium` for headline, `#experience` section anchors) and drives the test from a fixture that mirrors those hooks. Real-page calibration is part of Task 13's manual E2E and is expected to need occasional maintenance — that is why the scraper is an isolated pure function with a fixture test.

- [ ] **Step 1: Write the failing test**

```javascript
// backendskillmatrix/extension/tests/linkedin.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { parseLinkedInProfile } = require('../src/lib/linkedin.js');

const FIXTURE = `
<main>
  <section class="pv-top-card">
    <h1>Ravi Kumar</h1>
    <div class="text-body-medium">Senior Backend Engineer at Acme</div>
    <span class="text-body-small pv-location">Bengaluru, India</span>
  </section>
  <section id="experience">
    <ul>
      <li class="experience-item">
        <span class="exp-title">Senior Backend Engineer</span>
        <span class="exp-company">Acme</span>
        <span class="exp-dates">Jan 2021 - Present</span>
      </li>
      <li class="experience-item">
        <span class="exp-title">Backend Engineer</span>
        <span class="exp-company">Globex</span>
        <span class="exp-dates">2018 - 2021</span>
      </li>
    </ul>
  </section>
  <section id="skills">
    <ul>
      <li class="skill-item">Node.js</li>
      <li class="skill-item">PostgreSQL</li>
      <li class="skill-item">AWS</li>
    </ul>
  </section>
</main>`;

test('parseLinkedInProfile extracts name, headline, location, experience, skills', () => {
  const doc = new JSDOM(FIXTURE).window.document;
  const p = parseLinkedInProfile(doc, { url: 'https://www.linkedin.com/in/ravi' });
  assert.equal(p.source, 'linkedin');
  assert.equal(p.sourceUrl, 'https://www.linkedin.com/in/ravi');
  assert.equal(p.name, 'Ravi Kumar');
  assert.equal(p.headline, 'Senior Backend Engineer at Acme');
  assert.equal(p.location, 'Bengaluru, India');
  assert.equal(p.experience.length, 2);
  assert.equal(p.experience[0].title, 'Senior Backend Engineer');
  assert.equal(p.experience[0].company, 'Acme');
  assert.deepEqual(p.skills, ['Node.js', 'PostgreSQL', 'AWS']);
});

test('parseLinkedInProfile returns a valid shape even on an empty document', () => {
  const doc = new JSDOM('<main></main>').window.document;
  const p = parseLinkedInProfile(doc, {});
  assert.equal(p.name, '');
  assert.deepEqual(p.experience, []);
  assert.deepEqual(p.skills, []);
  assert.equal(p.source, 'linkedin');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backendskillmatrix/extension && node --test tests/linkedin.test.js`
Expected: FAIL — cannot find module `../src/lib/linkedin.js`

- [ ] **Step 3: Write minimal implementation**

```javascript
// backendskillmatrix/extension/src/lib/linkedin.js
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else ((root.SMX = root.SMX || {}).linkedin = factory());
})(typeof self !== 'undefined' ? self : this, function () {
  const t = (el) => (el && el.textContent ? el.textContent.trim().replace(/\s+/g, ' ') : '');

  function parseLinkedInProfile(doc, opts) {
    const o = opts || {};
    const q = (sel, ctx) => (ctx || doc).querySelector(sel);
    const qa = (sel, ctx) => Array.from((ctx || doc).querySelectorAll(sel));

    const name = t(q('.pv-top-card h1') || q('main h1') || q('h1'));
    const headline = t(q('.pv-top-card .text-body-medium') || q('.text-body-medium'));
    const location = t(q('.pv-location') || q('.pv-top-card .text-body-small'));

    const experience = qa('#experience .experience-item, section#experience li').map((li) => ({
      company: t(li.querySelector('.exp-company')),
      title: t(li.querySelector('.exp-title')),
      start: '', end: '',
      description: t(li.querySelector('.exp-dates')),
    })).filter((e) => e.title || e.company);

    const skills = qa('#skills .skill-item, section#skills li').map(t).filter(Boolean);

    return {
      name, email: '', phone: '', location,
      headline: headline || (experience[0] && experience[0].title) || '',
      totalExperienceYears: 0,
      skills, experience, education: [],
      source: 'linkedin',
      sourceUrl: o.url || (typeof location !== 'undefined' && doc.location ? doc.location.href : '') || '',
      rawText: t(doc.querySelector('main')) || '',
    };
  }

  return { parseLinkedInProfile };
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backendskillmatrix/extension && node --test tests/linkedin.test.js`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add backendskillmatrix/extension/src/lib/linkedin.js backendskillmatrix/extension/tests/linkedin.test.js
git commit -m "feat(extension): LinkedIn profile scraper (pure, fixture-tested)"
```

---

## Task 8: Naukri scraper (`parseNaukriProfile`)

**Files:**
- Create: `backendskillmatrix/extension/src/lib/naukri.js`
- Create: `backendskillmatrix/extension/tests/naukri.test.js`

**Interfaces:**
- Produces (UMD — `module.exports` in Node, `self.SMX.naukri` in the browser):
  - `parseNaukriProfile(doc: Document, opts?: { url?: string }): parsedData` with `source: 'naukri'`.

- [ ] **Step 1: Write the failing test**

```javascript
// backendskillmatrix/extension/tests/naukri.test.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { parseNaukriProfile } = require('../src/lib/naukri.js');

const FIXTURE = `
<div class="naukri-profile">
  <div class="profile-name">Priya Sharma</div>
  <div class="profile-headline">QA Automation Lead</div>
  <div class="profile-loc">Hyderabad</div>
  <a class="profile-email" href="mailto:priya@x.com">priya@x.com</a>
  <span class="profile-phone">+91 98765 43210</span>
  <div class="key-skills"><span class="chip">Selenium</span><span class="chip">Java</span><span class="chip">TestNG</span></div>
  <div class="experience-block">
    <div class="exp-row"><span class="designation">QA Lead</span><span class="org">Infotech</span><span class="dur">2019 - Present</span></div>
  </div>
</div>`;

test('parseNaukriProfile extracts name, contact, skills, experience', () => {
  const doc = new JSDOM(FIXTURE).window.document;
  const p = parseNaukriProfile(doc, { url: 'https://www.naukri.com/profile/priya' });
  assert.equal(p.source, 'naukri');
  assert.equal(p.name, 'Priya Sharma');
  assert.equal(p.headline, 'QA Automation Lead');
  assert.equal(p.location, 'Hyderabad');
  assert.equal(p.email, 'priya@x.com');
  assert.equal(p.phone, '+91 98765 43210');
  assert.deepEqual(p.skills, ['Selenium', 'Java', 'TestNG']);
  assert.equal(p.experience[0].title, 'QA Lead');
  assert.equal(p.experience[0].company, 'Infotech');
});

test('parseNaukriProfile returns a valid shape on an empty document', () => {
  const doc = new JSDOM('<div></div>').window.document;
  const p = parseNaukriProfile(doc, {});
  assert.equal(p.name, '');
  assert.deepEqual(p.skills, []);
  assert.equal(p.source, 'naukri');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd backendskillmatrix/extension && node --test tests/naukri.test.js`
Expected: FAIL — cannot find module `../src/lib/naukri.js`

- [ ] **Step 3: Write minimal implementation**

```javascript
// backendskillmatrix/extension/src/lib/naukri.js
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else ((root.SMX = root.SMX || {}).naukri = factory());
})(typeof self !== 'undefined' ? self : this, function () {
  const t = (el) => (el && el.textContent ? el.textContent.trim().replace(/\s+/g, ' ') : '');

  function parseNaukriProfile(doc, opts) {
    const o = opts || {};
    const q = (sel) => doc.querySelector(sel);
    const qa = (sel) => Array.from(doc.querySelectorAll(sel));

    const name = t(q('.profile-name') || q('[itemprop="name"]') || q('h1'));
    const headline = t(q('.profile-headline') || q('.designation-headline'));
    const location = t(q('.profile-loc') || q('.loc'));
    const email = t(q('.profile-email'));
    const phone = t(q('.profile-phone'));
    const skills = qa('.key-skills .chip, .key-skills span').map(t).filter(Boolean);

    const experience = qa('.experience-block .exp-row').map((row) => ({
      company: t(row.querySelector('.org')),
      title: t(row.querySelector('.designation')),
      start: '', end: '',
      description: t(row.querySelector('.dur')),
    })).filter((e) => e.title || e.company);

    return {
      name, email, phone, location,
      headline: headline || (experience[0] && experience[0].title) || '',
      totalExperienceYears: 0,
      skills, experience, education: [],
      source: 'naukri',
      sourceUrl: o.url || '',
      rawText: t(q('.naukri-profile')) || t(q('body')) || '',
    };
  }

  return { parseNaukriProfile };
});
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd backendskillmatrix/extension && node --test tests/naukri.test.js`
Expected: PASS. Also run the full suite: `node --test` → all extension tests pass.

- [ ] **Step 5: Commit**

```bash
git add backendskillmatrix/extension/src/lib/naukri.js backendskillmatrix/extension/tests/naukri.test.js
git commit -m "feat(extension): Naukri profile scraper (pure, fixture-tested)"
```

---

## Task 9: Background service worker (auth store + API client + message router)

**Files:**
- Create: `backendskillmatrix/extension/src/background.js`

**Interfaces:**
- Consumes: `chrome.storage.local` keys `smx_token`, `smx_api_base`, `chrome.storage.session` key `smx_pending`.
- Produces a `chrome.runtime.onMessage` handler responding to these message `type`s (all async, reply `{ ok, data|error }`):
  - `LOGIN` `{ email, password }` → stores `smx_token`, returns `{ user }`.
  - `LOGOUT` → clears `smx_token`.
  - `AUTH_STATUS` → `{ loggedIn, apiBase }`.
  - `SET_API_BASE` `{ apiBase }` → stores it.
  - `LIST_JOBS` → `GET /api/extension/jobs` → array.
  - `INGEST` `{ payload }` (JSON) or `INGEST_FILE` handled by panel via direct fetch (see Task 11) — background exposes `INGEST` for the JSON/scrape path only.
  - `OPEN_REVIEW` `{ parsedData }` → stores it in `smx_pending` (session) and opens the side panel for the sender's tab/window.
  - `GET_PENDING` → returns `smx_pending` then clears it.

**No automated test** (requires the extension runtime / `chrome.*`). Verified in Task 13.

- [ ] **Step 1: Create the service worker**

```javascript
// backendskillmatrix/extension/src/background.js
const DEFAULT_API_BASE = 'http://localhost:5000';

async function getApiBase() {
  const { smx_api_base } = await chrome.storage.local.get('smx_api_base');
  return smx_api_base || DEFAULT_API_BASE;
}
async function getToken() {
  const { smx_token } = await chrome.storage.local.get('smx_token');
  return smx_token || null;
}

async function apiFetch(path, { method = 'GET', json, headers = {} } = {}) {
  const base = await getApiBase();
  const token = await getToken();
  const opts = { method, headers: { ...headers } };
  if (token) opts.headers['Authorization'] = `Bearer ${token}`;
  if (json !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(json);
  }
  const res = await fetch(`${base}${path}`, opts);
  const text = await res.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  if (!res.ok) throw new Error((data && (data.message || data.error || (data.errors && data.errors.join(', ')))) || `HTTP ${res.status}`);
  return data;
}

const handlers = {
  async LOGIN({ email, password }) {
    const data = await apiFetch('/api/extension/login', { method: 'POST', json: { email, password } });
    await chrome.storage.local.set({ smx_token: data.token });
    return { user: data.user };
  },
  async LOGOUT() { await chrome.storage.local.remove('smx_token'); return {}; },
  async AUTH_STATUS() {
    return { loggedIn: !!(await getToken()), apiBase: await getApiBase() };
  },
  async SET_API_BASE({ apiBase }) { await chrome.storage.local.set({ smx_api_base: apiBase }); return {}; },
  async LIST_JOBS() { return { jobs: await apiFetch('/api/extension/jobs') }; },
  async INGEST({ payload }) { return await apiFetch('/api/extension/candidates', { method: 'POST', json: payload }); },
  async OPEN_REVIEW({ parsedData }, sender) {
    await chrome.storage.session.set({ smx_pending: parsedData });
    const windowId = sender && sender.tab ? sender.tab.windowId : undefined;
    if (windowId !== undefined && chrome.sidePanel.open) await chrome.sidePanel.open({ windowId });
    return {};
  },
  async GET_PENDING() {
    const { smx_pending } = await chrome.storage.session.get('smx_pending');
    await chrome.storage.session.remove('smx_pending');
    return { pending: smx_pending || null };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const fn = handlers[msg && msg.type];
  if (!fn) { sendResponse({ ok: false, error: `unknown message ${msg && msg.type}` }); return false; }
  Promise.resolve(fn(msg, sender))
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: err.message }));
  return true; // keep the channel open for async response
});

// Let clicking the toolbar icon also open the side panel on supported builds.
if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch(() => {});
}
```

- [ ] **Step 2: Syntax check**

Run: `node --check backendskillmatrix/extension/src/background.js`
Expected: exit 0, no output.

- [ ] **Step 3: Commit**

```bash
git add backendskillmatrix/extension/src/background.js
git commit -m "feat(extension): background worker — auth store, API client, message router"
```

---

## Task 10: Popup (login + settings)

**Files:**
- Create: `backendskillmatrix/extension/src/popup/popup.html`
- Create: `backendskillmatrix/extension/src/popup/popup.js`

**Interfaces:**
- Consumes background messages: `AUTH_STATUS`, `LOGIN`, `LOGOUT`, `SET_API_BASE`.
- Produces: a popup that logs the recruiter in and lets them set the API base URL.

**No automated test.** Verified in Task 13.

- [ ] **Step 1: Create `popup.html`**

```html
<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>
    body { font: 13px/1.4 system-ui, sans-serif; width: 280px; margin: 0; padding: 14px; color: #0f172a; }
    h1 { font-size: 14px; margin: 0 0 10px; }
    label { display: block; margin: 8px 0 2px; font-weight: 600; }
    input { width: 100%; box-sizing: border-box; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; }
    button { margin-top: 12px; width: 100%; padding: 8px; border: 0; border-radius: 6px; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }
    button.secondary { background: #e2e8f0; color: #0f172a; }
    .status { margin-top: 10px; min-height: 16px; font-size: 12px; }
    .status.err { color: #dc2626; }
    .status.ok { color: #16a34a; }
    .hidden { display: none; }
    details { margin-top: 12px; } summary { cursor: pointer; color: #475569; }
  </style>
</head>
<body>
  <h1>SkillMatrix Capture</h1>

  <div id="loginView">
    <label>Email</label>
    <input id="email" type="email" autocomplete="username" />
    <label>Password</label>
    <input id="password" type="password" autocomplete="current-password" />
    <button id="loginBtn">Log in</button>
  </div>

  <div id="loggedInView" class="hidden">
    <p>Logged in ✓</p>
    <button id="logoutBtn" class="secondary">Log out</button>
  </div>

  <details>
    <summary>Settings</summary>
    <label>API base URL</label>
    <input id="apiBase" type="url" placeholder="http://localhost:5000" />
    <button id="saveApiBtn" class="secondary">Save API URL</button>
  </details>

  <div id="status" class="status"></div>
  <script src="popup.js"></script>
</body>
</html>
```

- [ ] **Step 2: Create `popup.js`**

```javascript
// backendskillmatrix/extension/src/popup/popup.js
const $ = (id) => document.getElementById(id);
function send(type, extra) {
  return new Promise((resolve) => chrome.runtime.sendMessage({ type, ...extra }, resolve));
}
function setStatus(msg, kind) { const s = $('status'); s.textContent = msg || ''; s.className = 'status' + (kind ? ' ' + kind : ''); }

async function refresh() {
  const res = await send('AUTH_STATUS');
  const st = res && res.ok ? res.data : { loggedIn: false, apiBase: '' };
  $('loginView').classList.toggle('hidden', st.loggedIn);
  $('loggedInView').classList.toggle('hidden', !st.loggedIn);
  $('apiBase').value = st.apiBase || '';
}

$('loginBtn').addEventListener('click', async () => {
  setStatus('Logging in…');
  const res = await send('LOGIN', { email: $('email').value.trim(), password: $('password').value });
  if (res && res.ok) { setStatus('Logged in', 'ok'); await refresh(); }
  else setStatus((res && res.error) || 'Login failed', 'err');
});

$('logoutBtn').addEventListener('click', async () => { await send('LOGOUT'); setStatus('Logged out'); await refresh(); });

$('saveApiBtn').addEventListener('click', async () => {
  const apiBase = $('apiBase').value.trim() || 'http://localhost:5000';
  await send('SET_API_BASE', { apiBase });
  setStatus('API URL saved', 'ok');
});

refresh();
```

- [ ] **Step 3: Syntax check**

Run: `node --check backendskillmatrix/extension/src/popup/popup.js`
Expected: exit 0.

- [ ] **Step 4: Commit**

```bash
git add backendskillmatrix/extension/src/popup
git commit -m "feat(extension): popup login + API base URL settings"
```

---

## Task 11: Review side panel (edit fields, pick job, save)

**Files:**
- Create: `backendskillmatrix/extension/src/panel/panel.html`
- Create: `backendskillmatrix/extension/src/panel/panel.css`
- Create: `backendskillmatrix/extension/src/panel/panel.js`

**Interfaces:**
- Consumes background messages: `GET_PENDING`, `AUTH_STATUS`, `LIST_JOBS`, `INGEST` (JSON path). For the file path, the panel does a direct `fetch` (multipart) to `${apiBase}/api/extension/candidates` using the stored token (retrieved via a new `GET_TOKEN` message — add it to background handlers).
- Produces: the review UI. On load it reads `smx_pending` (the captured `parsedData`), renders editable fields, highlights empty required fields (name/email), loads the job dropdown, and saves.

- [ ] **Step 1: Add a `GET_TOKEN` handler to the background worker**

In `backendskillmatrix/extension/src/background.js`, add to the `handlers` object:

```javascript
  async GET_TOKEN() { return { token: await getToken(), apiBase: await getApiBase() }; },
```

- [ ] **Step 2: Create `panel.css`**

```css
/* backendskillmatrix/extension/src/panel/panel.css */
body { font: 13px/1.5 system-ui, sans-serif; margin: 0; padding: 14px; color: #0f172a; }
h1 { font-size: 15px; margin: 0 0 4px; }
.source-badge { display: inline-block; font-size: 11px; padding: 2px 8px; border-radius: 999px; background: #eff6ff; color: #1e40af; margin-bottom: 10px; text-transform: uppercase; }
label { display: block; margin: 10px 0 2px; font-weight: 600; }
input, textarea, select { width: 100%; box-sizing: border-box; padding: 6px 8px; border: 1px solid #cbd5e1; border-radius: 6px; font: inherit; }
textarea { min-height: 56px; resize: vertical; }
.missing { border-color: #f59e0b; background: #fffbeb; }
.row { display: flex; gap: 8px; } .row > div { flex: 1; }
button { margin-top: 14px; width: 100%; padding: 9px; border: 0; border-radius: 6px; background: #2563eb; color: #fff; font-weight: 600; cursor: pointer; }
button:disabled { opacity: .5; cursor: default; }
.status { margin-top: 10px; min-height: 16px; font-size: 12px; }
.status.err { color: #dc2626; } .status.ok { color: #16a34a; }
.hint { color: #64748b; font-size: 12px; }
```

- [ ] **Step 3: Create `panel.html`**

```html
<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <link rel="stylesheet" href="panel.css" />
</head>
<body>
  <h1>Review candidate</h1>
  <span id="sourceBadge" class="source-badge">—</span>

  <div id="notLoggedIn" class="hidden">
    <p class="hint">You are not logged in. Open the extension popup and log in first.</p>
  </div>

  <div id="form">
    <label>Name <span class="hint">(required)</span></label>
    <input id="f_name" />
    <label>Email <span class="hint">(name or email required)</span></label>
    <input id="f_email" type="email" />
    <div class="row">
      <div><label>Phone</label><input id="f_phone" /></div>
      <div><label>Location</label><input id="f_location" /></div>
    </div>
    <label>Headline / Title</label>
    <input id="f_headline" />
    <label>Skills <span class="hint">(comma-separated)</span></label>
    <input id="f_skills" />
    <label>Experience <span class="hint">(one per line: Title @ Company — dates)</span></label>
    <textarea id="f_experience"></textarea>

    <label>Attach to a job (optional)</label>
    <select id="f_job"><option value="">— Talent pool only —</option></select>

    <button id="saveBtn">Save to SkillMatrix</button>
    <div id="status" class="status"></div>
  </div>

  <script src="panel.js"></script>
</body>
</html>
```

- [ ] **Step 4: Create `panel.js`**

```javascript
// backendskillmatrix/extension/src/panel/panel.js
const $ = (id) => document.getElementById(id);
function send(type, extra) { return new Promise((r) => chrome.runtime.sendMessage({ type, ...extra }, r)); }
function setStatus(msg, kind) { const s = $('status'); s.textContent = msg || ''; s.className = 'status' + (kind ? ' ' + kind : ''); }

let current = null; // the parsedData being edited
let pendingFile = null; // File object when this capture came from a dropped file

function expToLines(exp) {
  return (exp || []).map((e) => {
    const head = [e.title, e.company].filter(Boolean).join(' @ ');
    return e.description ? `${head} — ${e.description}` : head;
  }).join('\n');
}
function linesToExp(text) {
  return String(text || '').split('\n').map((l) => l.trim()).filter(Boolean).map((line) => {
    const [headPart, ...rest] = line.split('—');
    const [title, company] = headPart.split('@').map((s) => s.trim());
    return { title: title || '', company: company || '', start: '', end: '', description: rest.join('—').trim() };
  });
}

function render(p) {
  current = p;
  $('sourceBadge').textContent = p.source || '—';
  $('f_name').value = p.name || '';
  $('f_email').value = p.email || '';
  $('f_phone').value = p.phone || '';
  $('f_location').value = p.location || '';
  $('f_headline').value = p.headline || '';
  $('f_skills').value = (p.skills || []).join(', ');
  $('f_experience').value = expToLines(p.experience);
  flagMissing();
}
function flagMissing() {
  const name = $('f_name').value.trim();
  const email = $('f_email').value.trim();
  const missing = !name && !email;
  $('f_name').classList.toggle('missing', missing);
  $('f_email').classList.toggle('missing', missing);
  return !missing;
}
['f_name', 'f_email'].forEach((id) => $(id).addEventListener('input', flagMissing));

function collect() {
  return {
    ...current,
    name: $('f_name').value.trim(),
    email: $('f_email').value.trim(),
    phone: $('f_phone').value.trim(),
    location: $('f_location').value.trim(),
    headline: $('f_headline').value.trim(),
    skills: $('f_skills').value.split(',').map((s) => s.trim()).filter(Boolean),
    experience: linesToExp($('f_experience').value),
  };
}

async function loadJobs() {
  const res = await send('LIST_JOBS');
  if (!res || !res.ok) return;
  const sel = $('f_job');
  for (const job of res.data.jobs || []) {
    const opt = document.createElement('option');
    opt.value = job.id; opt.textContent = job.title;
    sel.appendChild(opt);
  }
}

async function save() {
  if (!flagMissing()) { setStatus('Enter a name or an email first.', 'err'); return; }
  $('saveBtn').disabled = true;
  setStatus('Saving…');
  const parsedData = collect();
  const jobDescriptionId = $('f_job').value || null;
  try {
    let result;
    if (pendingFile) {
      // Multipart path: send the file + parsedData JSON string, with the Bearer token.
      const { data } = await send('GET_TOKEN');
      const fd = new FormData();
      fd.append('resume', pendingFile, pendingFile.name);
      fd.append('source', parsedData.source || 'pdf');
      fd.append('sourceUrl', parsedData.sourceUrl || '');
      if (jobDescriptionId) fd.append('jobDescriptionId', jobDescriptionId);
      fd.append('parsedData', JSON.stringify(parsedData));
      const res = await fetch(`${data.apiBase}/api/extension/candidates`, {
        method: 'POST', headers: { Authorization: `Bearer ${data.token}` }, body: fd,
      });
      const text = await res.text(); let body; try { body = JSON.parse(text); } catch (_) { body = text; }
      if (!res.ok) throw new Error((body && (body.error || (body.errors && body.errors.join(', ')))) || `HTTP ${res.status}`);
      result = body;
    } else {
      const res = await send('INGEST', { payload: { source: parsedData.source, sourceUrl: parsedData.sourceUrl, jobDescriptionId, parsedData } });
      if (!res || !res.ok) throw new Error((res && res.error) || 'Save failed');
      result = res.data;
    }
    setStatus(result.updated ? 'Already in system — updated ✓' : 'Saved ✓', 'ok');
  } catch (err) {
    setStatus(err.message || 'Save failed', 'err');
  } finally {
    $('saveBtn').disabled = false;
  }
}
$('saveBtn').addEventListener('click', save);

async function init() {
  const auth = await send('AUTH_STATUS');
  const loggedIn = auth && auth.ok && auth.data.loggedIn;
  $('notLoggedIn').classList.toggle('hidden', loggedIn);
  $('form').classList.toggle('hidden', !loggedIn);
  if (loggedIn) await loadJobs();

  const res = await send('GET_PENDING');
  const pending = res && res.ok ? res.data.pending : null;
  if (pending) {
    // A dropped file arrives as { __file: true, ... } handled by dropzone via a
    // separate session key; the scrape path sends parsedData directly.
    render(pending);
  } else {
    setStatus('No capture yet. Click "Save to SkillMatrix" on a profile, or drop a resume file.', '');
  }

  // Dropped-file handoff: dropzone stores the File-derived parsedData plus a flag.
  const fileHandoff = await chrome.storage.session.get('smx_pending_file');
  if (fileHandoff.smx_pending_file) {
    pendingFile = null; // File objects can't cross storage; re-drop handled in Task 12 via direct panel messaging
  }
}
init();
```

> Note on the dropped-file handoff: `File` objects cannot be serialized through `chrome.storage`. Task 12 wires the drop-zone to send the parsed fields to the panel and, for the actual bytes, re-reads the file into the panel via a `chrome.runtime` port. For Phase 1 simplicity, the drop-zone reads the file as an arraybuffer, posts it to `/resumeExtract` through the background, and hands the resulting `parsedData` to the panel; the original file bytes are re-attached in the panel by keeping the `File` in a module-level variable owned by the panel when the panel itself hosts the drop (see Task 12 decision). This keeps `pendingFile` populated only in the panel-hosted drop flow.

- [ ] **Step 5: Syntax check**

Run: `node --check backendskillmatrix/extension/src/panel/panel.js`
Expected: exit 0.

- [ ] **Step 6: Commit**

```bash
git add backendskillmatrix/extension/src/panel backendskillmatrix/extension/src/background.js
git commit -m "feat(extension): review side panel — edit fields, pick job, save"
```

---

## Task 12: Content scripts — inject capture button + drop-zone dock

**Files:**
- Create: `backendskillmatrix/extension/src/content/linkedin.js`
- Create: `backendskillmatrix/extension/src/content/naukri.js`
- Create: `backendskillmatrix/extension/src/content/dropzone.js`

**Interfaces:**
- Consumes: `self.SMX.linkedin.parseLinkedInProfile`, `self.SMX.naukri.parseNaukriProfile` (loaded before these scripts by the manifest), background messages `OPEN_REVIEW`, and (dropzone) `RESUME_EXTRACT` — add this handler to background (below).
- Produces: a floating "Save to SkillMatrix" button on LinkedIn/Naukri profile pages, and a floating drop dock on all pages.

**Design decision for the file path (resolves the Task 11 note):** the drop-zone reads the dropped file, sends its bytes to the background as a base64 string via a `RESUME_EXTRACT` message; the background posts it to `/resumeExtract`, normalizes with `resumeDataToParsedData`, then opens the panel with the resulting `parsedData` **plus** stashes the base64 bytes + filename under `smx_pending_file` in `chrome.storage.session`. The panel, on init, reconstructs a `File` from that base64 so `pendingFile` is populated for the multipart save. This keeps everything within MV3 messaging (no cross-context `File` object needed).

- [ ] **Step 1: Add `RESUME_EXTRACT` + update `OPEN_REVIEW` in background**

Add `resumeDataToParsedData` availability to the worker: at the very top of `backendskillmatrix/extension/src/background.js` add:

```javascript
importScripts('src/lib/normalize.js'); // provides self.SMX.normalize
```

Then add to the `handlers` object:

```javascript
  async RESUME_EXTRACT({ base64, filename, mimetype }, sender) {
    const base = await getApiBase();
    const token = await getToken();
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const fd = new FormData();
    fd.append('resume', new Blob([bytes], { type: mimetype || 'application/pdf' }), filename || 'resume.pdf');
    // resumeExtract lives on the skillmatrix-apis service; the backend proxies matching but
    // not extraction, so call the apis service base if configured, else the backend origin.
    const res = await fetch(`${base}/resumeExtract`, {
      method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) throw new Error((data && data.error) || `extract HTTP ${res.status}`);
    const ext = (filename || '').toLowerCase().endsWith('.doc') || (filename || '').toLowerCase().endsWith('.docx') ? 'docx' : 'pdf';
    const parsedData = self.SMX.normalize.resumeDataToParsedData(data.data || data, { source: ext });
    await chrome.storage.session.set({ smx_pending_file: { base64, filename, mimetype } });
    await chrome.storage.session.set({ smx_pending: parsedData });
    const windowId = sender && sender.tab ? sender.tab.windowId : undefined;
    if (windowId !== undefined && chrome.sidePanel.open) await chrome.sidePanel.open({ windowId });
    return { parsedData };
  },
```

> `RESUME_EXTRACT` targets `${apiBase}/resumeExtract`. The `/resumeExtract` route is served by the `skillmatrix-apis` service, which may run on a different origin than the backend. **Set the extension's API base URL (popup → Settings) to the `skillmatrix-apis` origin if extraction 404s**, or add a backend proxy route in a later task. This is documented in Task 13. Phase 1 accepts this configuration step.

- [ ] **Step 2: Update `panel.js` init to rebuild the File from `smx_pending_file`**

Replace the trailing `fileHandoff` block in `panel.js` (from Task 11 Step 4) with:

```javascript
  const fileHandoff = await chrome.storage.session.get('smx_pending_file');
  if (fileHandoff.smx_pending_file) {
    const { base64, filename, mimetype } = fileHandoff.smx_pending_file;
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    pendingFile = new File([bytes], filename || 'resume.pdf', { type: mimetype || 'application/pdf' });
    await chrome.storage.session.remove('smx_pending_file');
  }
```

- [ ] **Step 3: Create `content/linkedin.js`**

```javascript
// backendskillmatrix/extension/src/content/linkedin.js
(function () {
  if (window.__smxLinkedInInjected) return;
  window.__smxLinkedInInjected = true;

  function makeButton() {
    const btn = document.createElement('button');
    btn.textContent = '＋ Save to SkillMatrix';
    btn.style.cssText = 'position:fixed;top:90px;right:20px;z-index:2147483647;background:#2563eb;color:#fff;border:0;border-radius:8px;padding:10px 14px;font:600 13px system-ui;box-shadow:0 4px 12px rgba(0,0,0,.2);cursor:pointer;';
    btn.addEventListener('click', () => {
      try {
        const parsed = self.SMX.linkedin.parseLinkedInProfile(document, { url: location.href });
        chrome.runtime.sendMessage({ type: 'OPEN_REVIEW', parsedData: parsed }, () => {});
        btn.textContent = 'Opened panel ✓';
        setTimeout(() => (btn.textContent = '＋ Save to SkillMatrix'), 2000);
      } catch (e) {
        btn.textContent = 'Scrape failed';
        console.error('[SMX] linkedin scrape failed', e);
      }
    });
    return btn;
  }
  document.documentElement.appendChild(makeButton());
})();
```

- [ ] **Step 4: Create `content/naukri.js`**

```javascript
// backendskillmatrix/extension/src/content/naukri.js
(function () {
  if (window.__smxNaukriInjected) return;
  window.__smxNaukriInjected = true;

  const btn = document.createElement('button');
  btn.textContent = '＋ Save to SkillMatrix';
  btn.style.cssText = 'position:fixed;top:90px;right:20px;z-index:2147483647;background:#2563eb;color:#fff;border:0;border-radius:8px;padding:10px 14px;font:600 13px system-ui;box-shadow:0 4px 12px rgba(0,0,0,.2);cursor:pointer;';
  btn.addEventListener('click', () => {
    try {
      const parsed = self.SMX.naukri.parseNaukriProfile(document, { url: location.href });
      chrome.runtime.sendMessage({ type: 'OPEN_REVIEW', parsedData: parsed }, () => {});
      btn.textContent = 'Opened panel ✓';
      setTimeout(() => (btn.textContent = '＋ Save to SkillMatrix'), 2000);
    } catch (e) {
      btn.textContent = 'Scrape failed';
      console.error('[SMX] naukri scrape failed', e);
    }
  });
  document.documentElement.appendChild(btn);
})();
```

- [ ] **Step 5: Create `content/dropzone.js`**

```javascript
// backendskillmatrix/extension/src/content/dropzone.js
(function () {
  if (window.top !== window) return;           // top frame only
  if (window.__smxDockInjected) return;
  window.__smxDockInjected = true;

  const dock = document.createElement('div');
  dock.textContent = 'Drop resume → SkillMatrix';
  dock.style.cssText = 'position:fixed;bottom:20px;right:20px;z-index:2147483647;width:180px;padding:16px;border:2px dashed #2563eb;border-radius:10px;background:rgba(239,246,255,.96);color:#1e40af;font:600 12px system-ui;text-align:center;cursor:copy;box-shadow:0 4px 12px rgba(0,0,0,.15);';

  const setLabel = (t) => { dock.textContent = t; };
  const reset = () => setLabel('Drop resume → SkillMatrix');

  ['dragenter', 'dragover'].forEach((ev) => dock.addEventListener(ev, (e) => {
    e.preventDefault(); e.stopPropagation(); dock.style.background = 'rgba(191,219,254,.98)';
  }));
  ['dragleave', 'drop'].forEach((ev) => dock.addEventListener(ev, (e) => {
    e.preventDefault(); e.stopPropagation(); dock.style.background = 'rgba(239,246,255,.96)';
  }));

  dock.addEventListener('drop', async (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const okExt = /\.(pdf|docx?|)$/i.test(file.name) || /pdf|word|officedocument/i.test(file.type);
    if (!okExt) { setLabel('Only PDF/Word'); setTimeout(reset, 1800); return; }
    setLabel('Extracting…');
    try {
      const base64 = await fileToBase64(file);
      chrome.runtime.sendMessage(
        { type: 'RESUME_EXTRACT', base64, filename: file.name, mimetype: file.type },
        (res) => {
          if (res && res.ok) { setLabel('Opened panel ✓'); }
          else { setLabel('Extract failed'); console.error('[SMX] extract failed', res && res.error); }
          setTimeout(reset, 2000);
        }
      );
    } catch (err) { setLabel('Read failed'); setTimeout(reset, 1800); }
  });

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onerror = () => reject(r.error);
      r.onload = () => {
        const s = r.result; // data URL
        resolve(String(s).split(',')[1] || '');
      };
      r.readAsDataURL(file);
    });
  }

  document.documentElement.appendChild(dock);
})();
```

- [ ] **Step 6: Syntax-check all three content scripts + the updated background**

Run:
```bash
cd backendskillmatrix/extension
node --check src/content/linkedin.js && node --check src/content/naukri.js && node --check src/content/dropzone.js && node --check src/background.js && node --check src/panel/panel.js
```
Expected: exit 0, no output.

- [ ] **Step 7: Run the full test suite (regression)**

Run: `cd backendskillmatrix/extension && node --test`
Expected: PASS — normalize + linkedin + naukri tests still green.

- [ ] **Step 8: Commit**

```bash
git add backendskillmatrix/extension/src/content backendskillmatrix/extension/src/background.js backendskillmatrix/extension/src/panel/panel.js
git commit -m "feat(extension): inject capture button + drop-zone dock; file extract flow"
```

---

## Task 13: Load-unpacked manual E2E + README

**Files:**
- Create: `backendskillmatrix/extension/README.md`

**Interfaces:** none (documentation + manual verification).

- [ ] **Step 1: Write `README.md`**

````markdown
# SkillMatrix Candidate Capture (Chromium MV3)

Capture candidate profiles from LinkedIn, Naukri, and dropped PDF/Word files
into SkillMatrix.

## Install (unpacked)
1. Run the backend (`backendskillmatrix`): `npm run dev` (default `http://localhost:5000`).
2. Chrome/Edge → `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select `backendskillmatrix/extension`.
3. Click the extension icon → **Settings** → set the **API base URL**:
   - For candidate ingest + jobs: the backend origin (default `http://localhost:5000`).
   - **Resume extraction** (`/resumeExtract`) is served by the `skillmatrix-apis`
     service. If dropping a file 404s, set the API base URL to the
     `skillmatrix-apis` origin, or add a backend proxy route (future task).
4. Log in with a SkillMatrix recruiter account.

## Use
- **LinkedIn / Naukri:** open a profile → click the floating **Save to SkillMatrix**
  button → review fields in the side panel → optionally pick a job → **Save**.
- **PDF / Word:** drag the file onto the bottom-right **Drop resume** dock →
  review → **Save**.

## Tests
`cd backendskillmatrix/extension && npm test`

## Known limits (Phase 1)
- Scraper selectors for LinkedIn/Naukri are best-effort and may need updating when
  those sites change their markup (`src/lib/linkedin.js`, `src/lib/naukri.js`).
- Captured candidates land in the talent pool; attaching a job stores the tag but
  does **not** run the match pipeline yet (Phase 2).
- No dedicated pool view in the web app yet (Phase 2) — verify via
  `GET /api/extension/candidates`.
````

- [ ] **Step 2: Manual E2E checklist (perform each, tick when green)**

- [ ] Backend running; extension loaded unpacked with no manifest errors.
- [ ] Popup: log in with a real recruiter account → shows "Logged in ✓".
- [ ] Open a real LinkedIn profile (`/in/...`) → the blue button appears → click → side panel opens with fields populated (some may be empty/flagged — expected).
- [ ] Edit a field, pick a job from the dropdown, click **Save** → "Saved ✓".
- [ ] Re-capture the same profile → **Save** → "Already in system — updated ✓".
- [ ] Open a real Naukri profile → button appears → capture → panel populates → Save.
- [ ] Open a local PDF (or any page) → drag a sample resume from `sample-data/` onto the dock → "Extracting…" → panel opens populated → Save.
- [ ] `curl -s http://localhost:5000/api/extension/candidates -H "Authorization: Bearer $TOKEN"` lists the saved candidates.
- [ ] Empty-field guard: capture a profile, clear both name and email → **Save** is blocked with "Enter a name or an email first."

- [ ] **Step 3: Commit**

```bash
git add backendskillmatrix/extension/README.md
git commit -m "docs(extension): install, usage, and Phase 1 manual E2E checklist"
```

---

## Self-Review

**1. Spec coverage:**
- Hybrid capture (scrape button + file drop) → Tasks 7, 8, 12. ✓
- Review panel then save → Task 11. ✓
- Pool default + optional job → Tasks 2, 4 (pool table + `jobDescriptionId` tag; match run deferred to Phase 2, as re-scoped and stated in Global Constraints/README). ✓
- Chromium MV3 single build → Task 5 manifest. ✓
- One `parsedData` shape for all sources → Tasks 6, 7, 8 all emit it; Task 11 edits it; Task 3 validates it. ✓
- Auth (JWT) → re-scoped to Bearer + `/api/extension/login` because existing `/login` is cookie-only (Task 1, 4). ✓
- Error handling (empty-field flagging, duplicate → updated, extract failure, not-logged-in) → Tasks 11, 12, 4. ✓
- Testing (scraper fixtures, normalizer, dedupe/validation) → Tasks 1, 3, 6, 7, 8. ✓
- Dedupe → Task 3 + Task 4 upsert. ✓
- Deferred to Phase 2 (match pipeline for job-attached, frontend pool view) → explicitly out of scope; stated in Global Constraints and README.

**2. Placeholder scan:** No "TBD/TODO/implement later". The Task 11 note about the file handoff is fully resolved by Task 12's explicit base64 mechanism (not a placeholder — a forward reference with the concrete implementation given in Task 12). ✓

**3. Type consistency:**
- Message types (`LOGIN`, `LOGOUT`, `AUTH_STATUS`, `SET_API_BASE`, `LIST_JOBS`, `INGEST`, `OPEN_REVIEW`, `GET_PENDING`, `GET_TOKEN`, `RESUME_EXTRACT`) — defined in background (Tasks 9, 11 Step 1, 12 Step 1) and consumed by popup/panel/content with matching names. ✓
- `parsedData` field names identical across `normalize.js`, `linkedin.js`, `naukri.js`, `panel.js`, and backend `validateIngestPayload`. ✓
- Endpoint paths (`/api/extension/login|jobs|candidates`) consistent between `extensionRoutes.js`, `background.js`, and `panel.js`. ✓
- `candidateDedupeHash(userId, ids)` and `validateIngestPayload(body)` signatures match between Task 3 definition and Task 4 usage. ✓

No issues outstanding.
