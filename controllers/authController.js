const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { validationResult } = require('express-validator');
const SqlModels = require('../models/sequelize');
const { User: SqlUser, PasswordResetToken: SqlPasswordResetToken } = SqlModels;
const { transporter } = require('../utils/email');
const { generateResetToken } = require('../utils/random');
const { toUserView } = require('../utils/userView');

const JWT_SECRET = process.env.JWT_SECRET;

exports.login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const user = await SqlUser.findOne({ where: { email } });
    if (!user) return res.status(400).json({ message: 'Invalid email or password.' });

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) return res.status(400).json({ message: 'Invalid email or password.' });

    if (!user.isAdmin) {
      if (!user.isEmailVerified) {
        return res.status(400).json({ message: 'Please verify your email first.' });
      }
      if (!user.isApproved) {
        return res.status(400).json({ message: 'Your account is pending admin approval.' });
      }
      if (user.subscriptionPlan === 'trial' && user.subscriptionExpiresAt && new Date() > user.subscriptionExpiresAt) {
        return res.status(400).json({ message: 'Trial expired. Contact admin.' });
      }
    }

    const token = jwt.sign(
      { id: user.id, isAdmin: user.isAdmin, email: user.email },
      JWT_SECRET,
      { expiresIn: '1h' }
    );

    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict'
    });

    res.status(200).json({
      message: 'Login successful.',
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        isAdmin: user.isAdmin
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ message: 'Server error.' });
  }
};

exports.register = async (req, res, next) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array().map(err => err.msg)
      });
    }

    const { fullName, email, password, mobileNumber, companyName, designation } = req.body;
    const emailDomain = email.split('@')[1];
    const blockedDomains = process.env.BLOCKED_DOMAINS ? process.env.BLOCKED_DOMAINS.split(',') : [];

    if (blockedDomains.includes(emailDomain)) {
      return res.status(400).json({
        success: false,
        message: 'Personal email domains are not allowed. Please use your company email.'
      });
    }

    const existingUser = await SqlUser.findOne({ where: { email } });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'User with this email already exists. Please login or use a different email.'
      });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = await SqlUser.create({
      fullName, email, password: hashedPassword, mobileNumber, companyName, designation,
      subscriptionPlan: 'trial',
      subscriptionExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      subscriptionIsActive: true,
      subscriptionLimitsJdUploads: 1,
      subscriptionLimitsResumeUploads: 10,
      subscriptionLimitsAssessments: 1
    });

    const verificationToken = jwt.sign({ email }, JWT_SECRET, { expiresIn: '1h' });
    const verificationLink = `${process.env.BACKEND_URL}/verify-email?token=${verificationToken}`;

    try {
      await transporter.sendMail({
        from: `"SkillMatrix AI" <${process.env.EMAIL_USER}>`,
        to: email,
        subject: 'Verify Your Email - SkillMatrix AI',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #2563eb;">Welcome to SkillMatrix AI, ${fullName}!</h2>
            <p>Thank you for registering. Please verify your email address to continue:</p>
            <div style="text-align: center; margin: 20px 0;">
              <a href="${verificationLink}" 
                 style="background-color: #2563eb; color: white; padding: 10px 20px; 
                        text-decoration: none; border-radius: 5px; display: inline-block;">
                Verify Email
              </a>
            </div>
            <p>After verification, your account will be reviewed by our admin team.</p>
            <p>You'll receive another email once your account is approved.</p>
            <p style="font-size: 12px; color: #6b7280;">If you didn't request this, please ignore this email.</p>
          </div>
        `
      });
    } catch (emailError) {
      console.error('Failed to send verification email:', emailError);
    }

    try {
      const adminEmail = process.env.ADMIN_EMAIL || 'skillmatrixai@gmail.com';
      const adminDashboardLink = `${process.env.FRONTEND_URL}/dashboard/admin`;
      await transporter.sendMail({
        from: `"SkillMatrix AI" <${process.env.EMAIL_USER}>`,
        to: adminEmail,
        subject: 'New User Registration Needs Approval',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #2563eb;">New User Registration</h2>
            <p>A new user has registered and needs approval:</p>
            <ul style="list-style: none; padding: 0;">
              <li><strong>Name:</strong> ${fullName}</li>
              <li><strong>Email:</strong> ${email}</li>
              <li><strong>Company:</strong> ${companyName}</li>
              <li><strong>Designation:</strong> ${designation}</li>
              <li><strong>Mobile:</strong> ${mobileNumber}</li>
            </ul>
            <div style="text-align: center; margin: 20px 0;">
              <a href="${adminDashboardLink}" 
                 style="background-color: #2563eb; color: white; padding: 10px 20px; 
                        text-decoration: none; border-radius: 5px; display: inline-block;">
                View in Admin Dashboard
              </a>
            </div>
          </div>
        `
      });
    } catch (adminEmailError) {
      console.error('Failed to send admin notification:', adminEmailError);
    }

    return res.status(201).json({
      success: true,
      message: 'Registration successful! Please check your email to verify your account.'
    });
  } catch (error) {
    console.error('Registration error:', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred during registration. Please try again later.'
    });
  }
};

exports.forgotPassword = async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ error: 'Invalid email' });
  }

  const { email } = req.body;

  try {
    const user = await SqlUser.findOne({ where: { email } });
    if (!user) {
      return res.status(404).json({ error: 'Email not found' });
    }

    await SqlPasswordResetToken.destroy({ where: { email } });
    const token = generateResetToken();
    await SqlPasswordResetToken.create({ email, token });

    const resetLink = `${process.env.FRONTEND_URL}/reset-password?token=${token}&email=${encodeURIComponent(email)}`;

    try {
      await transporter.sendMail({
        from: `"ATS Support" <${process.env.EMAIL_USER}>`,
        to: email,
        subject: 'Password Reset Request',
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #2563eb;">Password Reset</h2>
            <p>You requested a password reset. Click below to proceed:</p>
            <a href="${resetLink}" 
               style="background-color: #2563eb; color: white; padding: 10px 20px; 
                      text-decoration: none; border-radius: 5px; display: inline-block;">
              Reset Password
            </a>
            <p style="color: #6b7280; font-size: 12px; margin-top: 20px;">
              This link expires in 15 minutes. If you didn\'t request this, please ignore this email.
            </p>
          </div>
        `
      });
    } catch (emailError) {
      console.error('Password reset email send failed:', emailError);
    }

    res.json({ success: true });
  } catch (error) {
    console.error('Password reset error:', error);
    res.status(500).json({ error: 'Failed to process request' });
  }
};

exports.resetPassword = async (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ errors: errors.array() });
  }

  const { token, email, password } = req.body;

  try {
    const resetToken = await SqlPasswordResetToken.findOne({ where: { token, email } });
    if (!resetToken || resetToken.expiresAt < new Date()) {
      return res.status(400).json({ error: 'Invalid or expired token' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    await SqlUser.update({ password: hashedPassword }, { where: { email } });
    await SqlPasswordResetToken.destroy({ where: { id: resetToken.id } });

    res.json({ success: true });
  } catch (error) {
    console.error('Password reset error:', error);
    res.status(500).json({ error: 'Failed to reset password' });
  }
};

exports.verifyEmail = async (req, res, next) => {
  const { token } = req.query;

  if (!token) {
    return res.status(400).render('verifyError', {
      errorMessage: 'Verification token is missing.'
    });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await SqlUser.findOne({ where: { email: decoded.email } });
    if (user) {
      await user.update({ isEmailVerified: true });
    } else {
      return res.status(400).render('verifyError', {
        errorMessage: 'Invalid token or user not found.'
      });
    }

    return res.render('verifySuccess');
  } catch (error) {
    console.error('Email verification error:', error);
    let msg = 'Email verification failed.';
    if (error.name === 'TokenExpiredError') {
      msg = 'Verification link has expired. Please request a new one.';
    } else if (error.name === 'JsonWebTokenError') {
      msg = 'Invalid verification token.';
    }
    return res.status(400).render('verifyError', { errorMessage: msg });
  }
};

exports.logout = async (req, res, next) => {
  res.clearCookie('token', { path: '/' });
  res.clearCookie('refreshToken', { path: '/' });
  res.status(200).json({ message: 'Logged out successfully' });
};

exports.getUser = async (req, res, next) => {
  try {
    const user = await SqlUser.findByPk(req.user.id, { attributes: { exclude: ['password'] } });
    res.status(200).json({ user: toUserView(user) });
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({ message: 'Server error.' });
  }
};
