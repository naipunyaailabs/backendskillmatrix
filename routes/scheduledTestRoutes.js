const express = require('express');
const multer = require('multer');
const router = express.Router();
const scheduledTestController = require('../controllers/scheduledTestController');
const { authenticateJWT } = require('../middleware/auth');

const upload = multer({ storage: multer.memoryStorage() });

router.post('/schedule-test', authenticateJWT, upload.fields([{ name: 'resume' }, { name: 'job_description' }]), scheduledTestController.scheduleTest);
router.get('/scheduled-tests', authenticateJWT, scheduledTestController.list);
router.get('/scheduled-tests/:id', authenticateJWT, scheduledTestController.getById);
router.get('/scheduled-tests/:id/details', authenticateJWT, scheduledTestController.getDetails);
router.get('/scheduled-tests/by-assessment-session/:assessmentSessionId', authenticateJWT, scheduledTestController.getByAssessmentSession);
router.put('/scheduled-tests/:id', authenticateJWT, scheduledTestController.update);
router.delete('/scheduled-tests/:id', authenticateJWT, scheduledTestController.cancel);
router.get('/validate-scheduled-assessment/:token', scheduledTestController.validateScheduledAssessment);

module.exports = router;
