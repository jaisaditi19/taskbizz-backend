"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getOrgMfaPolicy = getOrgMfaPolicy;
exports.updateOrgMfaPolicy = updateOrgMfaPolicy;
exports.resetMemberTwoFactor = resetMemberTwoFactor;
exports.setupTwoFactor = setupTwoFactor;
exports.confirmTwoFactor = confirmTwoFactor;
exports.verifyTwoFactorLogin = verifyTwoFactorLogin;
const bcrypt_1 = __importDefault(require("bcrypt"));
const crypto_1 = __importDefault(require("crypto"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const qrcode_1 = __importDefault(require("qrcode"));
const otplib_1 = require("otplib");
const container_1 = require("../di/container");
const cryptoUtils_1 = require("../utils/cryptoUtils");
const orgCache_1 = require("../utils/orgCache");
function signAccessToken(payload) {
    return jsonwebtoken_1.default.sign(payload, process.env.JWT_SECRET, { expiresIn: "1d" });
}
function signRefreshToken(payload) {
    return jsonwebtoken_1.default.sign(payload, process.env.JWT_REFRESH_SECRET, {
        expiresIn: "7d",
    });
}
async function issueSessionForUser(res, prisma, user) {
    const accessToken = signAccessToken({
        id: user.id,
        role: user.role,
        orgId: user.orgId,
    });
    const refreshToken = signRefreshToken({
        id: user.id,
        role: user.role,
        orgId: user.orgId,
    });
    await (0, orgCache_1.cacheUserOrgPointer)(user.id, user.orgId ?? null);
    if (user.orgId)
        await (0, orgCache_1.primeOrgSnapshot)(user.orgId);
    const refreshTokenExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await prisma.refreshToken.create({
        data: {
            token: refreshToken,
            userId: user.id,
            expiresAt: refreshTokenExpiry,
        },
    });
    res.cookie("refreshToken", refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.cookie("accessToken", accessToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 24 * 60 * 60 * 1000,
        path: "/",
    });
    const isSuperAdmin = Boolean(process.env.SUPER_ADMIN_EMAIL &&
        user.email.toLowerCase() ===
            process.env.SUPER_ADMIN_EMAIL.trim().toLowerCase());
    return {
        token: accessToken,
        user: {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            isSuperAdmin,
            twoFactorEnabled: Boolean(user.twoFactorEnabled),
            phone: user.phone || null,
            orgId: user.orgId || null,
        },
    };
}
function resolveUserIdFromAuthOrToken(req, expectedPurpose) {
    const tokenFromBody = req.body?.setupToken || req.body?.tempToken;
    if (tokenFromBody) {
        try {
            const decoded = jsonwebtoken_1.default.verify(String(tokenFromBody), process.env.JWT_SECRET);
            if (decoded?.id && decoded?.purpose === expectedPurpose) {
                return { userId: String(decoded.id), fromChallengeToken: true };
            }
        }
        catch {
            return null;
        }
    }
    const authHeader = req.headers.authorization;
    const cookieToken = req.cookies?.accessToken;
    const headerToken = authHeader && authHeader.startsWith("Bearer ")
        ? authHeader.split(" ")[1]
        : undefined;
    const sessionToken = cookieToken || headerToken;
    if (sessionToken) {
        try {
            const decoded = jsonwebtoken_1.default.verify(sessionToken, process.env.JWT_SECRET);
            if (decoded?.id && decoded?.type !== "CLIENT") {
                return { userId: String(decoded.id), fromChallengeToken: false };
            }
        }
        catch {
            return null;
        }
    }
    return null;
}
/* ==========================================================================
   1. Org-Level MFA Policy (Org Admin Only)
   ========================================================================== */
/**
 * GET /api/org/mfa-policy
 */
async function getOrgMfaPolicy(req, res) {
    try {
        const orgId = req.user?.orgId;
        if (!orgId) {
            return res.status(400).json({ ok: false, message: "Organization ID required" });
        }
        const core = (0, container_1.getCorePrisma)();
        const org = await core.organization.findUnique({
            where: { id: orgId },
            select: { id: true, name: true, mfaEnforced: true },
        });
        if (!org) {
            return res.status(404).json({ ok: false, message: "Organization not found" });
        }
        return res.json({
            ok: true,
            orgId: org.id,
            mfaEnforced: Boolean(org.mfaEnforced),
        });
    }
    catch (err) {
        console.error("getOrgMfaPolicy error:", err);
        return res.status(500).json({ ok: false, message: "Failed to load MFA policy" });
    }
}
/**
 * PATCH /api/org/mfa-policy
 * Body: { mfaEnforced: boolean }
 */
async function updateOrgMfaPolicy(req, res) {
    try {
        const orgId = req.user?.orgId;
        if (!orgId) {
            return res.status(400).json({ ok: false, message: "Organization ID required" });
        }
        const { mfaEnforced } = req.body || {};
        if (typeof mfaEnforced !== "boolean") {
            return res.status(400).json({
                ok: false,
                message: "mfaEnforced (boolean) is required",
            });
        }
        const core = (0, container_1.getCorePrisma)();
        const updated = await core.organization.update({
            where: { id: orgId },
            data: { mfaEnforced },
            select: { id: true, name: true, mfaEnforced: true },
        });
        return res.json({
            ok: true,
            orgId: updated.id,
            mfaEnforced: updated.mfaEnforced,
            message: mfaEnforced
                ? "MFA is now enforced for all members of this organization."
                : "Organization-wide MFA enforcement has been turned off.",
        });
    }
    catch (err) {
        console.error("updateOrgMfaPolicy error:", err);
        return res.status(500).json({ ok: false, message: "Failed to update MFA policy" });
    }
}
/**
 * POST /api/org/mfa-reset/:userId
 * Allows Org Admin to reset a member's Authenticator 2FA if they lost their phone.
 */
async function resetMemberTwoFactor(req, res) {
    try {
        const orgId = req.user?.orgId;
        const targetUserId = req.params.userId;
        if (!orgId || !targetUserId) {
            return res.status(400).json({ ok: false, message: "orgId and userId required" });
        }
        const core = (0, container_1.getCorePrisma)();
        const target = await core.user.findFirst({
            where: { id: targetUserId, orgId },
            select: { id: true, name: true, email: true },
        });
        if (!target) {
            return res.status(404).json({ ok: false, message: "Member not found in your org" });
        }
        await core.user.update({
            where: { id: target.id },
            data: {
                twoFactorEnabled: false,
                twoFactorSecretEnc: null,
                twoFactorPendingSecretEnc: null,
                twoFactorBackupCodes: null,
            },
        });
        return res.json({
            ok: true,
            message: `2FA reset for ${target.name} (${target.email}). They will re-enroll on next login.`,
        });
    }
    catch (err) {
        console.error("resetMemberTwoFactor error:", err);
        return res.status(500).json({ ok: false, message: "Failed to reset member 2FA" });
    }
}
/* ==========================================================================
   2. User TOTP Authenticator Setup & Login Verification
   ========================================================================== */
/**
 * POST /api/auth/2fa/setup
 * Accepts Bearer JWT OR { setupToken } (for forced enrollment at login).
 */
async function setupTwoFactor(req, res) {
    try {
        const resolved = resolveUserIdFromAuthOrToken(req, "2FA_SETUP");
        if (!resolved) {
            return res.status(401).json({ ok: false, message: "Unauthorized" });
        }
        const core = (0, container_1.getCorePrisma)();
        const user = await core.user.findUnique({
            where: { id: resolved.userId },
            select: { id: true, email: true, twoFactorEnabled: true },
        });
        if (!user) {
            return res.status(404).json({ ok: false, message: "User not found" });
        }
        const secret = (0, otplib_1.generateSecret)();
        const otpAuthUri = (0, otplib_1.generateURI)({
            issuer: "TaskBizz",
            label: user.email,
            secret,
        });
        const qrCodeDataUrl = await qrcode_1.default.toDataURL(otpAuthUri);
        await core.user.update({
            where: { id: user.id },
            data: { twoFactorPendingSecretEnc: (0, cryptoUtils_1.encryptSecret)(secret) },
        });
        return res.json({
            ok: true,
            qrCodeDataUrl,
            manualKey: secret,
            otpAuthUri,
        });
    }
    catch (err) {
        console.error("setupTwoFactor error:", err);
        return res.status(500).json({ ok: false, message: "Failed to setup 2FA" });
    }
}
/**
 * POST /api/auth/2fa/confirm
 * Body: { code, setupToken? }
 * Confirms the 6-digit code, activates 2FA, generates 8 backup codes,
 * and issues session tokens if setupToken was used during login.
 */
async function confirmTwoFactor(req, res) {
    try {
        const resolved = resolveUserIdFromAuthOrToken(req, "2FA_SETUP");
        if (!resolved) {
            return res.status(401).json({ ok: false, message: "Unauthorized" });
        }
        const code = String(req.body?.code || "").replace(/\s+/g, "").trim();
        if (!code) {
            return res.status(400).json({ ok: false, message: "6-digit code is required" });
        }
        const core = (0, container_1.getCorePrisma)();
        const user = await core.user.findUnique({
            where: { id: resolved.userId },
        });
        if (!user || !user.twoFactorPendingSecretEnc) {
            return res.status(400).json({
                ok: false,
                message: "No pending 2FA setup found. Please start setup again.",
            });
        }
        const secret = (0, cryptoUtils_1.decryptSecret)(user.twoFactorPendingSecretEnc);
        const check = (0, otplib_1.verifySync)({ secret, token: code, epochTolerance: 30 });
        if (!check.valid) {
            return res.status(400).json({
                ok: false,
                message: "Invalid authenticator code. Please try again.",
            });
        }
        // Generate 8 one-time recovery backup codes
        const plainBackupCodes = [];
        const hashedBackupCodes = [];
        for (let i = 0; i < 8; i++) {
            const raw = crypto_1.default.randomBytes(4).toString("hex").toUpperCase();
            const formatted = `${raw.slice(0, 4)}-${raw.slice(4)}`;
            plainBackupCodes.push(formatted);
            hashedBackupCodes.push(await bcrypt_1.default.hash(formatted, 8));
        }
        const updatedUser = await core.user.update({
            where: { id: user.id },
            data: {
                twoFactorEnabled: true,
                twoFactorSecretEnc: user.twoFactorPendingSecretEnc,
                twoFactorPendingSecretEnc: null,
                twoFactorBackupCodes: hashedBackupCodes,
            },
        });
        if (resolved.fromChallengeToken) {
            const session = await issueSessionForUser(res, core, updatedUser);
            return res.json({
                ok: true,
                message: "2FA enabled and signed in successfully",
                backupCodes: plainBackupCodes,
                ...session,
            });
        }
        return res.json({
            ok: true,
            message: "2FA enabled successfully",
            backupCodes: plainBackupCodes,
        });
    }
    catch (err) {
        console.error("confirmTwoFactor error:", err);
        return res.status(500).json({ ok: false, message: "Failed to confirm 2FA" });
    }
}
/**
 * POST /api/auth/2fa/verify-login
 * Body: { tempToken, code }
 */
async function verifyTwoFactorLogin(req, res) {
    try {
        const { tempToken, code: rawCode } = req.body || {};
        if (!tempToken || !rawCode) {
            return res.status(400).json({
                ok: false,
                message: "tempToken and authenticator code are required",
            });
        }
        let decoded;
        try {
            decoded = jsonwebtoken_1.default.verify(String(tempToken), process.env.JWT_SECRET);
        }
        catch {
            return res.status(401).json({
                ok: false,
                message: "2FA session expired. Please log in again.",
            });
        }
        if (!decoded?.id || decoded?.purpose !== "2FA_CHALLENGE") {
            return res.status(401).json({ ok: false, message: "Invalid 2FA token" });
        }
        const core = (0, container_1.getCorePrisma)();
        const user = await core.user.findUnique({
            where: { id: String(decoded.id) },
        });
        if (!user || !user.twoFactorEnabled || !user.twoFactorSecretEnc) {
            return res.status(400).json({ ok: false, message: "2FA is not enabled for this user" });
        }
        const code = String(rawCode).trim();
        const secret = (0, cryptoUtils_1.decryptSecret)(user.twoFactorSecretEnc);
        const totpCheck = (0, otplib_1.verifySync)({
            secret,
            token: code.replace(/\s+/g, ""),
            epochTolerance: 30,
        });
        let verified = totpCheck.valid;
        // Fallback: check one-time backup codes (e.g. ABCD-1234)
        if (!verified && Array.isArray(user.twoFactorBackupCodes)) {
            const codes = [...user.twoFactorBackupCodes];
            const upperCode = code.toUpperCase();
            for (let i = 0; i < codes.length; i++) {
                if (await bcrypt_1.default.compare(upperCode, codes[i])) {
                    verified = true;
                    codes.splice(i, 1); // consume backup code
                    await core.user.update({
                        where: { id: user.id },
                        data: { twoFactorBackupCodes: codes },
                    });
                    break;
                }
            }
        }
        if (!verified) {
            return res.status(400).json({
                ok: false,
                message: "Invalid authenticator or backup code",
            });
        }
        const session = await issueSessionForUser(res, core, user);
        return res.status(200).json({ ok: true, ...session });
    }
    catch (err) {
        console.error("verifyTwoFactorLogin error:", err);
        return res.status(500).json({ ok: false, message: "Failed to verify 2FA login" });
    }
}
