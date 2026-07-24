const express = require('express');
const router = express.Router();
const interviewController = require('../controllers/interviewController');
const { authenticateJWT } = require('../middleware/auth');

// Public: the candidate's interview room page validates its token here (no auth).
router.get('/interviews/room/:roomToken', interviewController.validateRoom);

router.post('/interviews/schedule', authenticateJWT, interviewController.schedule);
router.post('/interviews/ensure-by-session', authenticateJWT, interviewController.ensureBySession);
router.put('/interviews/update-status', authenticateJWT, interviewController.updateStatus);
router.put('/interviews/:id', authenticateJWT, interviewController.update);
router.post('/interviews/feedback', authenticateJWT, interviewController.feedback);
router.post('/interviews/send-invitation', authenticateJWT, interviewController.sendInvitation);
router.get('/interviews/scheduled-test/:scheduledTestId', authenticateJWT, interviewController.getByScheduledTest);

module.exports = router;
