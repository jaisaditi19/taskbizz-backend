import { Router } from "express";
import { createOrganization, getOrganizationDetails, upload, getDailyProgress } from "../controllers/orgController";
import { authenticate } from "../middlewares/auth";
import { authorize } from "../middlewares/authorize";
import { requireWriteAccess } from "../middlewares/subscription";
import {
  getOrgEmailSettings,
  upsertOrgEmailSettings,
  testOrgEmailSettings,
  deleteOrgEmailSettings,
} from "../controllers/orgEmailController";
import {
  getOrgMfaPolicy,
  updateOrgMfaPolicy,
  resetMemberTwoFactor,
} from "../controllers/twoFactorController";


const router = Router();

// Only allow authenticated users to create org
router.post("/create", authenticate, authorize("ADMIN"),requireWriteAccess, upload, createOrganization);
router.get("/details", authenticate, getOrganizationDetails);
router.get(
  "/progress",
  authenticate,
  authorize("ADMIN"),
  getDailyProgress
);

// Org Custom Outbound Email (SMTP) Settings
router.get("/email-settings", authenticate, authorize("ADMIN"), getOrgEmailSettings);
router.put("/email-settings", authenticate, authorize("ADMIN"), requireWriteAccess, upsertOrgEmailSettings);
router.post("/email-settings/test", authenticate, authorize("ADMIN"), testOrgEmailSettings);
router.delete("/email-settings", authenticate, authorize("ADMIN"), requireWriteAccess, deleteOrgEmailSettings);

// Org-Wide MFA Enforcement Policy (Org Admin)
router.get("/mfa-policy", authenticate, getOrgMfaPolicy);
router.patch("/mfa-policy", authenticate, authorize("ADMIN"), requireWriteAccess, updateOrgMfaPolicy);
router.post("/mfa-reset/:userId", authenticate, authorize("ADMIN"), requireWriteAccess, resetMemberTwoFactor);

export default router;
