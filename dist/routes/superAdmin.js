"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// src/routes/superAdmin.ts
const express_1 = require("express");
const auth_1 = require("../middlewares/auth");
const requireSuperAdmin_1 = require("../middlewares/requireSuperAdmin");
const superAdminController_1 = require("../controllers/superAdminController");
const router = (0, express_1.Router)();
router.use(auth_1.authenticate, requireSuperAdmin_1.requireSuperAdmin);
router.get("/summary", superAdminController_1.getSuperAdminSummary);
router.get("/organizations", superAdminController_1.listSuperAdminOrganizations);
router.get("/organizations/:orgId", superAdminController_1.getSuperAdminOrganizationDetail);
router.patch("/organizations/:orgId/email-addon", superAdminController_1.toggleSuperAdminOrgEmailAddon);
router.get("/renewals", superAdminController_1.getSuperAdminRenewals);
exports.default = router;
