const express = require('express');
const multer = require('multer');
const router = express.Router();
const assessmentController = require('../controllers/assessmentController');
const { authenticateJWT } = require('../middleware/auth');

const upload = multer({ storage: multer.memoryStorage() });
const audioUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'audio/wav' || file.mimetype === 'audio/x-wav' || file.mimetype === 'audio/wave' || file.originalname.match(/\.wav$/i)) {
      cb(null, true);
    } else {
      cb(new Error('Only WAV audio files are allowed'), false);
    }
  }
}).single('audio');

router.post('/generate-questions', assessmentController.generateQuestions);
router.post('/generate-voice-questions', assessmentController.generateVoiceQuestions);
router.post('/create-custom-assessment', authenticateJWT, assessmentController.createCustomAssessment);
router.post('/send-test-link', authenticateJWT, assessmentController.sendTestLink);
router.post('/start-assessment-recording', assessmentController.startAssessmentRecording);
router.post('/complete-assessment', assessmentController.completeAssessment);
router.patch('/update-answer/:token', assessmentController.updateAnswer);
router.post('/start-voice-assessment', assessmentController.startVoiceAssessment);
router.post('/submit-voice-answer', audioUpload, assessmentController.submitVoiceAnswer);
router.post('/complete-voice-assessment', assessmentController.completeVoiceAssessment);
router.get('/validate-assessment/:token', assessmentController.validateAssessment);
router.post('/request-otp/:token', assessmentController.requestOtp);
router.post('/verify-otp/:token', assessmentController.verifyOtp);
router.get('/assessment-questions/:token', assessmentController.getAssessmentQuestions);
router.post('/evaluate-answers/:sessionId', assessmentController.evaluateAnswers);
router.post('/submit-score', assessmentController.submitScore);
router.get('/assessment-session/:sessionId/voice-answers', authenticateJWT, assessmentController.getSessionVoiceAnswers);
router.get('/assessment-session/:sessionId', authenticateJWT, assessmentController.getSession);
router.get('/assessment-session/:sessionId/full-results', authenticateJWT, assessmentController.getFullResults);

module.exports = router;
