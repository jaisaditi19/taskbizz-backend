"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const orgController_1 = require("../controllers/orgController");
const auth_1 = require("../middlewares/auth");
const authorize_1 = require("../middlewares/authorize");
const subscription_1 = require("../middlewares/subscription");
const orgEmailController_1 = require("../controllers/orgEmailController");
const twoFactorController_1 = require("../controllers/twoFactorController");
const router = (0, express_1.Router)();
// Only allow authenticated users to create org
router.post("/create", auth_1.authenticate, (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, orgController_1.upload, orgController_1.createOrganization);
router.get("/details", auth_1.authenticate, orgController_1.getOrganizationDetails);
router.get("/progress", auth_1.authenticate, (0, authorize_1.authorize)("ADMIN"), orgController_1.getDailyProgress);
// Org Custom Outbound Email (SMTP) Settings
router.get("/email-settings", auth_1.authenticate, (0, authorize_1.authorize)("ADMIN"), orgEmailController_1.getOrgEmailSettings);
router.put("/email-settings", auth_1.authenticate, (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, orgEmailController_1.upsertOrgEmailSettings);
router.post("/email-settings/test", auth_1.authenticate, (0, authorize_1.authorize)("ADMIN"), orgEmailController_1.testOrgEmailSettings);
router.delete("/email-settings", auth_1.authenticate, (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, orgEmailController_1.deleteOrgEmailSettings);
// Org-Wide MFA Enforcement Policy (Org Admin)
router.get("/mfa-policy", auth_1.authenticate, twoFactorController_1.getOrgMfaPolicy);
router.patch("/mfa-policy", auth_1.authenticate, (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, twoFactorController_1.updateOrgMfaPolicy);
router.post("/mfa-reset/:userId", auth_1.authenticate, (0, authorize_1.authorize)("ADMIN"), subscription_1.requireWriteAccess, twoFactorController_1.resetMemberTwoFactor);
exports.default = router;
