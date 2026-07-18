const express = require('express');
const router = express.Router();
const decisionController = require('../controllers/decisionController');
const { authenticateJWT } = require('../middleware/auth');

router.get('/candidate-decisions', authenticateJWT, decisionController.list);
router.get('/candidate-decisions/scheduled-test/:scheduledTestId', authenticateJWT, decisionController.getByScheduledTest);
router.get('/candidate-decisions/:id', authenticateJWT, decisionController.getById);
router.post('/candidate-decisions', authenticateJWT, decisionController.makeDecision);

module.exports = router;
