const express = require('express');
const router = express.Router();
const reportController = require('../controllers/reportController');
const SqlModels = require('../models/sequelize');
const { authenticateJWT } = require('../middleware/auth');
const { verifyOwnership } = require('../middleware/ownership');

router.get('/reports/user', authenticateJWT, reportController.listReports);
router.get('/reports/:assessmentSessionId', authenticateJWT, reportController.getReport);
router.post('/generate-report/:sessionId', authenticateJWT, verifyOwnership(SqlModels.AssessmentSession), reportController.generateReport);
router.post('/reprocess-assessment/:sessionId', authenticateJWT, verifyOwnership(SqlModels.AssessmentSession), reportController.reprocessAssessment);
router.post('/debug/complete-session/:sessionId', authenticateJWT, reportController.debugCompleteSession);

module.exports = router;
