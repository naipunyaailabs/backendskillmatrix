const express = require('express');
const multer = require('multer');
const router = express.Router();
const jdController = require('../controllers/jdController');
const SqlModels = require('../models/sequelize');
const { authenticateJWT } = require('../middleware/auth');
const { verifyOwnership } = require('../middleware/ownership');

const upload = multer({ storage: multer.memoryStorage() });

// /api/job-descriptions/* routes
router.get('/job-descriptions', authenticateJWT, jdController.list);
router.get('/job-descriptions/:jobDescriptionId', authenticateJWT, verifyOwnership(SqlModels.JobDescription), jdController.getById);
router.get('/job-descriptions/:id/content', authenticateJWT, verifyOwnership(SqlModels.JobDescription), jdController.getContent);
router.get('/job-descriptions/:id/details', authenticateJWT, verifyOwnership(SqlModels.JobDescription), jdController.getDetails);
router.put('/job-descriptions/:id/title', authenticateJWT, verifyOwnership(SqlModels.JobDescription), jdController.updateTitle);
router.put('/job-descriptions/:id/hiring-manager', authenticateJWT, verifyOwnership(SqlModels.JobDescription), jdController.updateHiringManager);
router.delete('/job-descriptions/:id', authenticateJWT, verifyOwnership(SqlModels.JobDescription), jdController.remove);
router.post('/job-descriptions/upload', authenticateJWT, upload.single('job_description'), jdController.upload);

// /api/jd/* routes
router.post('/jd/generate', authenticateJWT, jdController.generateJD);
router.post('/jd/generate-kpi', authenticateJWT, jdController.generateKpiKra);
router.put('/job-descriptions/:id/kpi', authenticateJWT, verifyOwnership(SqlModels.JobDescription), jdController.updateKpiKra);
router.put('/job-descriptions/:id/salary-band', authenticateJWT, verifyOwnership(SqlModels.JobDescription), jdController.updateSalaryBand);
router.post('/jd/save', authenticateJWT, jdController.saveJD);

module.exports = router;
