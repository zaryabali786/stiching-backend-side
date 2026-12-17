import { Router } from 'express';
import {
  register,
  login,
  googleLogin,
  appleLogin,
  getMe,
  updateMe,
  logout,
  refreshSession,
  forgotPassword,
  resetPassword,
  changePassword,
  deleteMyAccount,
  deleteAccountPreview,
  requestLoginCode,
  verifyLoginCode,
} from '../controllers/auth.controller.js';
import { authenticate } from '../middlewares/auth.middleware.js';
import { validateRegister, validateLogin } from '../middlewares/validate.middleware.js';
import { changePasswordLimiter, codeLimiter, loginLimiter, refreshLimiter, registerLimiter, resetEmailLimiter, resetPasswordLimiter } from '../middlewares/rate-limit.middleware.js';

const router = Router();

router.post('/register', registerLimiter, validateRegister, register);
router.post('/login', loginLimiter, validateLogin, login);
router.post('/google', loginLimiter, googleLogin);
router.post('/apple', loginLimiter, appleLogin);
router.post('/refresh', refreshLimiter, refreshSession);
router.post('/forgot-password', resetEmailLimiter, forgotPassword);
router.post('/reset-password', resetPasswordLimiter, resetPassword);

router.get('/me', authenticate, getMe);
router.patch('/me', authenticate, updateMe);
router.post('/change-password', authenticate, changePasswordLimiter, changePassword);
router.post('/code/request', codeLimiter, requestLoginCode);
router.post('/code/verify', loginLimiter, verifyLoginCode);
router.get('/delete-account/preview', authenticate, deleteAccountPreview);
router.post('/delete-account', authenticate, changePasswordLimiter, deleteMyAccount);
router.post('/logout', authenticate, logout);

export default router;
