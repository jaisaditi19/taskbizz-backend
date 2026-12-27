// src/controllers/twoFactorController.ts
import type { Request, Response } from "express";
import bcrypt from "bcrypt";
import crypto from "crypto";
import jwt from "jsonwebtoken";
import QRCode from "qrcode";
import { generateSecret, generateURI, verifySync } from "otplib";
import { getCorePrisma } from "../di/container";
import { encryptSecret, decryptSecret } from "../utils/cryptoUtils";
import { cacheUserOrgPointer, primeOrgSnapshot } from "../utils/orgCache";

function signAccessToken(payload: object) {
  return jwt.sign(payload, process.env.JWT_SECRET!, { expiresIn: "1d" });
}

function signRefreshToken(payload: object) {
  return jwt.sign(payload, process.env.JWT_REFRESH_SECRET!, {
    expiresIn: "7d",
  });
}

async function issueSessionForUser(res: Response, prisma: any, user: any) {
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

  await cacheUserOrgPointer(user.id, user.orgId ?? null);
  if (user.orgId) await primeOrgSnapshot(user.orgId);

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

  const isSuperAdmin = Boolean(
    process.env.SUPER_ADMIN_EMAIL &&
      user.email.toLowerCase() ===
        process.env.SUPER_ADMIN_EMAIL.trim().toLowerCase()
  );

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

function resolveUserIdFromAuthOrToken(
  req: Request,
  expectedPurpose: "2FA_SETUP" | "2FA_CHALLENGE"
): { userId: string; fromChallengeToken: boolean } | null {
  const tokenFromBody = req.body?.setupToken || req.body?.tempToken;
  if (tokenFromBody) {
    try {
      const decoded = jwt.verify(
        String(tokenFromBody),
        process.env.JWT_SECRET!
      ) as any;
      if (decoded?.id && decoded?.purpose === expectedPurpose) {
        return { userId: String(decoded.id), fromChallengeToken: true };
      }
    } catch {
      return null;
    }
  }

  const authHeader = req.headers.authorization;
  const cookieToken = (req as any).cookies?.accessToken as string | undefined;
  const headerToken =
    authHeader && authHeader.startsWith("Bearer ")
      ? authHeader.split(" ")[1]
      : undefined;
  const sessionToken = cookieToken || headerToken;

  if (sessionToken) {
    try {
      const decoded = jwt.verify(
        sessionToken,
        process.env.JWT_SECRET!
      ) as any;
      if (decoded?.id && decoded?.type !== "CLIENT") {
        return { userId: String(decoded.id), fromChallengeToken: false };
      }
    } catch {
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
export async function getOrgMfaPolicy(req: Request, res: Response) {
  try {
    const orgId = (req.user as any)?.orgId;
    if (!orgId) {
      return res.status(400).json({ ok: false, message: "Organization ID required" });
    }

    const core = getCorePrisma();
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
  } catch (err: any) {
    console.error("getOrgMfaPolicy error:", err);
    return res.status(500).json({ ok: false, message: "Failed to load MFA policy" });
  }
}

/**
 * PATCH /api/org/mfa-policy
 * Body: { mfaEnforced: boolean }
 */
export async function updateOrgMfaPolicy(req: Request, res: Response) {
  try {
    const orgId = (req.user as any)?.orgId;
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

    const core = getCorePrisma();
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
  } catch (err: any) {
    console.error("updateOrgMfaPolicy error:", err);
    return res.status(500).json({ ok: false, message: "Failed to update MFA policy" });
  }
}

/**
 * POST /api/org/mfa-reset/:userId
 * Allows Org Admin to reset a member's Authenticator 2FA if they lost their phone.
 */
export async function resetMemberTwoFactor(req: Request, res: Response) {
  try {
    const orgId = (req.user as any)?.orgId;
    const targetUserId = req.params.userId;
    if (!orgId || !targetUserId) {
      return res.status(400).json({ ok: false, message: "orgId and userId required" });
    }

    const core = getCorePrisma();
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
        twoFactorBackupCodes: null as any,
      },
    });

    return res.json({
      ok: true,
      message: `2FA reset for ${target.name} (${target.email}). They will re-enroll on next login.`,
    });
  } catch (err: any) {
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
export async function setupTwoFactor(req: Request, res: Response) {
  try {
    const resolved = resolveUserIdFromAuthOrToken(req, "2FA_SETUP");
    if (!resolved) {
      return res.status(401).json({ ok: false, message: "Unauthorized" });
    }

    const core = getCorePrisma();
    const user = await core.user.findUnique({
      where: { id: resolved.userId },
      select: { id: true, email: true, twoFactorEnabled: true },
    });

    if (!user) {
      return res.status(404).json({ ok: false, message: "User not found" });
    }

    const secret = generateSecret();
    const otpAuthUri = generateURI({
      issuer: "TaskBizz",
      label: user.email,
      secret,
    });
    const qrCodeDataUrl = await QRCode.toDataURL(otpAuthUri);

    await core.user.update({
      where: { id: user.id },
      data: { twoFactorPendingSecretEnc: encryptSecret(secret) },
    });

    return res.json({
      ok: true,
      qrCodeDataUrl,
      manualKey: secret,
      otpAuthUri,
    });
  } catch (err: any) {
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
export async function confirmTwoFactor(req: Request, res: Response) {
  try {
    const resolved = resolveUserIdFromAuthOrToken(req, "2FA_SETUP");
    if (!resolved) {
      return res.status(401).json({ ok: false, message: "Unauthorized" });
    }

    const code = String(req.body?.code || "").replace(/\s+/g, "").trim();
    if (!code) {
      return res.status(400).json({ ok: false, message: "6-digit code is required" });
    }

    const core = getCorePrisma();
    const user = await core.user.findUnique({
      where: { id: resolved.userId },
    });

    if (!user || !user.twoFactorPendingSecretEnc) {
      return res.status(400).json({
        ok: false,
        message: "No pending 2FA setup found. Please start setup again.",
      });
    }

    const secret = decryptSecret(user.twoFactorPendingSecretEnc);
    const check = verifySync({ secret, token: code, epochTolerance: 30 });
    if (!check.valid) {
      return res.status(400).json({
        ok: false,
        message: "Invalid authenticator code. Please try again.",
      });
    }

    // Generate 8 one-time recovery backup codes
    const plainBackupCodes: string[] = [];
    const hashedBackupCodes: string[] = [];
    for (let i = 0; i < 8; i++) {
      const raw = crypto.randomBytes(4).toString("hex").toUpperCase();
      const formatted = `${raw.slice(0, 4)}-${raw.slice(4)}`;
      plainBackupCodes.push(formatted);
      hashedBackupCodes.push(await bcrypt.hash(formatted, 8));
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
  } catch (err: any) {
    console.error("confirmTwoFactor error:", err);
    return res.status(500).json({ ok: false, message: "Failed to confirm 2FA" });
  }
}

/**
 * POST /api/auth/2fa/verify-login
 * Body: { tempToken, code }
 */
export async function verifyTwoFactorLogin(req: Request, res: Response) {
  try {
    const { tempToken, code: rawCode } = req.body || {};
    if (!tempToken || !rawCode) {
      return res.status(400).json({
        ok: false,
        message: "tempToken and authenticator code are required",
      });
    }

    let decoded: any;
    try {
      decoded = jwt.verify(String(tempToken), process.env.JWT_SECRET!);
    } catch {
      return res.status(401).json({
        ok: false,
        message: "2FA session expired. Please log in again.",
      });
    }

    if (!decoded?.id || decoded?.purpose !== "2FA_CHALLENGE") {
      return res.status(401).json({ ok: false, message: "Invalid 2FA token" });
    }

    const core = getCorePrisma();
    const user = await core.user.findUnique({
      where: { id: String(decoded.id) },
    });

    if (!user || !user.twoFactorEnabled || !user.twoFactorSecretEnc) {
      return res.status(400).json({ ok: false, message: "2FA is not enabled for this user" });
    }

    const code = String(rawCode).trim();
    const secret = decryptSecret(user.twoFactorSecretEnc);
    const totpCheck = verifySync({
      secret,
      token: code.replace(/\s+/g, ""),
      epochTolerance: 30,
    });

    let verified = totpCheck.valid;

    // Fallback: check one-time backup codes (e.g. ABCD-1234)
    if (!verified && Array.isArray(user.twoFactorBackupCodes)) {
      const codes = [...(user.twoFactorBackupCodes as string[])];
      const upperCode = code.toUpperCase();
      for (let i = 0; i < codes.length; i++) {
        if (await bcrypt.compare(upperCode, codes[i])) {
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
  } catch (err: any) {
    console.error("verifyTwoFactorLogin error:", err);
    return res.status(500).json({ ok: false, message: "Failed to verify 2FA login" });
  }
}
