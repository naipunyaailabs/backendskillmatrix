const express = require('express');
const { body } = require('express-validator');
const router = express.Router();
const authController = require('../controllers/authController');
const { authenticateJWT } = require('../middleware/auth');

router.post('/login', authController.login);

router.post('/register', [
  body('fullName').notEmpty().withMessage('Full name is required'),
  body('email').isEmail().withMessage('Valid email is required'),
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
  body('mobileNumber').notEmpty().withMessage('Mobile number is required'),
  body('companyName').notEmpty().withMessage('Company name is required'),
  body('designation').notEmpty().withMessage('Designation is required'),
], authController.register);

router.post('/forgot-password',
  body('email').isEmail().normalizeEmail(),
  authController.forgotPassword
);

router.post('/reset-password', [
  body('token').notEmpty(),
  body('email').isEmail().normalizeEmail(),
  body('password').isLength({ min: 6 }),
  body('confirmPassword').custom((value, { req }) => value === req.body.password)
], authController.resetPassword);

router.get('/verify-email', authController.verifyEmail);
router.post('/logout', authController.logout);
router.get('/user', authenticateJWT, authController.getUser);

module.exports = router;
