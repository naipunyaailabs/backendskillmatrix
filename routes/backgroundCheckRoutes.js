const express = require('express');
const router = express.Router();
const controller = require('../controllers/backgroundCheckController');
const { authenticateJWT } = require('../middleware/auth');

// BGV is internal to the recruiting team — every route is authenticated, unlike
// the candidate offer-response and hiring-manager review pages which are
// token-gated for people with no SkillMatrix account.
router.get('/background-checks', authenticateJWT, controller.list);
router.post('/background-checks', authenticateJWT, controller.create);
router.put('/background-checks/:id', authenticateJWT, controller.update);
router.post('/background-checks/:id/resend-intimation', authenticateJWT, controller.resendIntimation);

module.exports = router;
