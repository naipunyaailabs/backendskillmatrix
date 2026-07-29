const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const controller = require('../controllers/offerResponseController');

// Public, token-gated candidate offer response. No authenticateJWT here by
// design — the candidate has no account. The token is the credential.
//
// Rate limited because these routes are unauthenticated and the token is the
// only thing standing between the internet and an offer record.
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many attempts. Please try again later.' },
});

router.get('/offers/respond/:token', limiter, controller.getOffer);
router.post('/offers/respond/:token/accept', limiter, controller.acceptOffer);
router.post('/offers/respond/:token/decline', limiter, controller.declineOffer);

module.exports = router;
