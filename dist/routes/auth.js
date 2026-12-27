"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const express_rate_limit_1 = __importDefault(require("express-rate-limit"));
const authController_1 = require("../controllers/authController");
const auth_1 = require("../middlewares/auth");
const twoFactorController_1 = require("../controllers/twoFactorController");
const router = (0, express_1.Router)();
const authLimiter = (0, express_rate_limit_1.default)({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, message: "Too many authentication attempts. Please try again later." },
});
const otpLimiter = (0, express_rate_limit_1.default)({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, message: "Too many OTP requests. Please try again later." },
});
router.post("/register", authLimiter, authController_1.registerUser);
router.post("/verify-otp", otpLimiter, authController_1.verifyOtp);
router.get("/me", auth_1.authenticate, authController_1.getMe);
router.post("/login", authLimiter, authController_1.loginUser);
router.post("/resend-otp", otpLimiter, authController_1.resendOtp);
// Send OTP for forgot password flow
router.post("/forgot-password", otpLimiter, authController_1.sendForgotPasswordOtp);
// Reset password using OTP
router.post("/reset-password", otpLimiter, authController_1.resetPasswordWithOtp);
router.post("/verify-forgot-otp", otpLimiter, authController_1.verifyForgotPasswordOtp);
router.post("/logout", authController_1.logoutUser);
router.post("/google-login", authLimiter, authController_1.googleLogin);
router.post("/refresh-token", authController_1.refreshToken);
// Two-Factor Authentication (TOTP Authenticator)
router.post("/2fa/setup", authLimiter, twoFactorController_1.setupTwoFactor);
router.post("/2fa/confirm", authLimiter, twoFactorController_1.confirmTwoFactor);
router.post("/2fa/verify-login", authLimiter, twoFactorController_1.verifyTwoFactorLogin);
exports.default = router;
