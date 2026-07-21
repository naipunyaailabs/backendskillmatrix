const express = require('express');
const multer = require('multer');
const router = express.Router();
const matchingController = require('../controllers/matchingController');
const { authenticateJWT } = require('../middleware/auth');
const { checkSubscription } = require('../middleware/subscription');

const upload = multer({ storage: multer.memoryStorage() });

// AI matching has no per-user upload quota — JD/resume counts are unlimited.
// (checkSubscription still gates inactive/expired accounts.)
router.post('/submit', authenticateJWT, checkSubscription, upload.fields([{ name: 'resumes' }, { name: 'job_description' }]), matchingController.submit);
router.get('/recommendations/candidates', authenticateJWT, matchingController.recommendations);
router.get('/candidate-filtering', authenticateJWT, matchingController.candidateFiltering);
router.get('/candidates/segmented', authenticateJWT, matchingController.segmentedCandidates);
router.get('/consent/:apiResponseId', matchingController.consent);

module.exports = router;
