// backendskillmatrix/routes/identityRoutes.js
const express = require('express');
const router = express.Router();
const c = require('../controllers/identityController');
const { authenticateJWT } = require('../middleware/auth');

router.get('/candidate-identities', authenticateJWT, c.list);
router.post('/candidate-identities/merge', authenticateJWT, c.merge);
router.post('/candidate-identities/split', authenticateJWT, c.split);

module.exports = router;
