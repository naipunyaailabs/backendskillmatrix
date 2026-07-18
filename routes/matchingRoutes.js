const express = require('express');
const multer = require('multer');
const router = express.Router();
const matchingController = require('../controllers/matchingController');
const { authenticateJWT } = require('../middleware/auth');
const { checkSubscription, checkUsageLimits } = require('../middleware/subscription');

const upload = multer({ storage: multer.memoryStorage() });

router.post('/submit', authenticateJWT, checkSubscription, checkUsageLimits('jdUploads'), checkUsageLimits('resumeUploads'), upload.fields([{ name: 'resumes' }, { name: 'job_description' }]), matchingController.submit);
router.get('/recommendations/candidates', authenticateJWT, matchingController.recommendations);
router.get('/candidate-filtering', authenticateJWT, matchingController.candidateFiltering);
router.get('/candidates/segmented', authenticateJWT, matchingController.segmentedCandidates);
router.get('/consent/:apiResponseId', matchingController.consent);

module.exports = router;
