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
router.post('/resume-extract', authenticateExtension, upload.single('resume'), controller.resumeExtractProxy);
router.post('/candidates', authenticateExtension, upload.single('resume'), controller.ingest);
router.get('/candidates', authenticateExtension, controller.listCandidates);

module.exports = router;
