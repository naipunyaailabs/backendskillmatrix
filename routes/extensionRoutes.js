const express = require('express');
const multer = require('multer');
const router = express.Router();
const controller = require('../controllers/extensionController');
const { authenticateExtension } = require('../middleware/extensionAuth');
const { sequelize } = require('../models/sequelize');
const { ensureCandidatesTable } = require('../utils/ensureCandidatesTable');

const upload = multer({ storage: multer.memoryStorage() });

// Ensure the Candidates table exists and carries the match columns
// (sequelize.sync is broken for MSSQL — see server.js). The DDL lives in
// utils/ensureCandidatesTable.js so the same statements back both this cold-boot
// call and scripts/sync-candidate-match-columns.js.
ensureCandidatesTable(sequelize).catch((e) => console.error('Candidates table ensure error:', e.message));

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
router.post('/resume-extract', authenticateExtension, upload.single('resume'), controller.resumeExtractProxy);
router.post('/candidates', authenticateExtension, upload.single('resume'), controller.ingest);
router.get('/candidates', authenticateExtension, controller.listCandidates);
router.post('/candidates/:id/match', authenticateExtension, controller.matchCandidate);

module.exports = router;
