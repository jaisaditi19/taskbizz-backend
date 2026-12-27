import { Router } from "express";
import rateLimit from "express-rate-limit";
import {
  registerUser,
  verifyOtp,
  getMe,
  resendOtp,
  sendForgotPasswordOtp,
  resetPasswordWithOtp,
  verifyForgotPasswordOtp,
  googleLogin,
  logoutUser,
  loginUser,
  refreshToken
} from "../controllers/authController";
import { authenticate } from "../middlewares/auth";
import {
  setupTwoFactor,
  confirmTwoFactor,
  verifyTwoFactorLogin,
} from "../controllers/twoFactorController";

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, message: "Too many authentication attempts. Please try again later." },
});

const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, message: "Too many OTP requests. Please try again later." },
});

router.post("/register", authLimiter, registerUser);
router.post("/verify-otp", otpLimiter, verifyOtp);
router.get("/me", authenticate, getMe);
router.post("/login", authLimiter, loginUser);

router.post("/resend-otp", otpLimiter, resendOtp);

// Send OTP for forgot password flow
router.post("/forgot-password", otpLimiter, sendForgotPasswordOtp);

// Reset password using OTP
router.post("/reset-password", otpLimiter, resetPasswordWithOtp);

router.post("/verify-forgot-otp", otpLimiter, verifyForgotPasswordOtp);

router.post("/logout", logoutUser);
router.post("/google-login", authLimiter, googleLogin);
router.post("/refresh-token", refreshToken);

// Two-Factor Authentication (TOTP Authenticator)
router.post("/2fa/setup", authLimiter, setupTwoFactor);
router.post("/2fa/confirm", authLimiter, confirmTwoFactor);
router.post("/2fa/verify-login", authLimiter, verifyTwoFactorLogin);

export default router;

