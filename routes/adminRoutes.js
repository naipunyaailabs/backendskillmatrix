const express = require('express');
const router = express.Router();
const adminController = require('../controllers/adminController');
const { authenticateJWT, isAdmin } = require('../middleware/auth');

router.get('/', authenticateJWT, isAdmin, adminController.listUsers);
router.get('/dashboard', authenticateJWT, isAdmin, adminController.dashboard);
router.get('/pending-users', authenticateJWT, isAdmin, adminController.pendingUsers);
router.post('/approve-user/:userId', authenticateJWT, isAdmin, adminController.approveUser);
router.put('/update-subscription/:userId', authenticateJWT, isAdmin, adminController.updateSubscription);
router.put('/update-user/:userId', authenticateJWT, isAdmin, adminController.updateUser);
router.put('/extend-trial/:userId', authenticateJWT, isAdmin, adminController.extendTrial);
router.delete('/delete-user/:userId', authenticateJWT, isAdmin, adminController.deleteUser);
router.get('/users/:id', authenticateJWT, isAdmin, adminController.getUserById);

module.exports = router;
