const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const controller = require('../controllers/managerReviewController');
const { authenticateJWT } = require('../middleware/auth');

// Public, token-gated manager review. No authenticateJWT on the token routes by
// design — the hiring manager has no SkillMatrix account. Rate limited because
// the token is the only credential.
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many attempts. Please try again later.' },
});

router.get('/manager/review/:token', limiter, controller.getReview);
router.post('/manager/review/:token', limiter, controller.submitReview);

// Recruiter-facing: list requested reviews, and send a candidate to a manager.
router.get('/manager-reviews', authenticateJWT, controller.list);
router.post('/manager-reviews', authenticateJWT, controller.create);

module.exports = router;
