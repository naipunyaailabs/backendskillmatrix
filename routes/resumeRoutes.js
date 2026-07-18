const express = require('express');
const router = express.Router();
const resumeController = require('../controllers/resumeController');
const SqlModels = require('../models/sequelize');
const { authenticateJWT } = require('../middleware/auth');
const { verifyOwnership } = require('../middleware/ownership');

router.get('/resumes/:resumeId', authenticateJWT, verifyOwnership(SqlModels.Resume), resumeController.getResume);
router.post('/resumes/bulk-download', authenticateJWT, resumeController.bulkDownload);

module.exports = router;
