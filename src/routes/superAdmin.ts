// src/routes/superAdmin.ts
import { Router } from "express";
import { authenticate } from "../middlewares/auth";
import { requireSuperAdmin } from "../middlewares/requireSuperAdmin";
import {
  getSuperAdminSummary,
  listSuperAdminOrganizations,
  getSuperAdminRenewals,
  getSuperAdminOrganizationDetail,
  toggleSuperAdminOrgEmailAddon,
} from "../controllers/superAdminController";

const router = Router();

router.use(authenticate, requireSuperAdmin);

router.get("/summary", getSuperAdminSummary);
router.get("/organizations", listSuperAdminOrganizations);
router.get("/organizations/:orgId", getSuperAdminOrganizationDetail);
router.patch("/organizations/:orgId/email-addon", toggleSuperAdminOrgEmailAddon);
router.get("/renewals", getSuperAdminRenewals);

export default router;
