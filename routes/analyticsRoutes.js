const express = require('express');
const router = express.Router();
const analyticsController = require('../controllers/analyticsController');
const { authenticateJWT } = require('../middleware/auth');

router.get('/analytics/recruiter', authenticateJWT, analyticsController.recruiter);

module.exports = router;
