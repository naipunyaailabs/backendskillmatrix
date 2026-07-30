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
// Lean candidate list for the Quick Schedule dropdown — see quickScheduleCandidates
// in matchingController.js for why this is a separate endpoint.
router.get('/quick-schedule-candidates', authenticateJWT, matchingController.quickScheduleCandidates);
router.get('/candidates/segmented', authenticateJWT, matchingController.segmentedCandidates);
router.get('/consent/:apiResponseId', matchingController.consent);

// Web-app mount for matching a captured (extension) candidate. Shares the
// controller with the extension's Bearer route, but authenticateJWT reads
// req.cookies.token only, so the app cannot reach the extension mount — and the
// extension router's wildcard CORS must not be extended to a cookie-auth route.
router.post('/captures/:id/match', authenticateJWT, require('../controllers/extensionController').matchCandidate);

module.exports = router;
