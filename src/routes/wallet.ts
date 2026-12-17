// src/routes/wallet.ts
import { Router } from "express";
import { authenticate } from "../middlewares/auth";
import { orgMiddleware } from "../middlewares/orgMiddleware";
import { authorize } from "../middlewares/authorize";
import { requireSuperAdmin } from "../middlewares/requireSuperAdmin";
import {
  getWalletBalanceHandler,
  getWalletTransactionsHandler,
  createRechargeOrderHandler,
  verifyRechargePaymentHandler,
  checkRechargeOrderStatusHandler,
  superAdminGetOrgWalletHandler,
  superAdminAdjustWalletHandler,
} from "../controllers/walletController";

const router = Router();

// ---------- Tenant Wallet Routes (Protected) ----------
router.get("/balance", authenticate, orgMiddleware, getWalletBalanceHandler);
router.get("/transactions", authenticate, orgMiddleware, getWalletTransactionsHandler);
router.post(
  "/recharge/create-order",
  authenticate,
  orgMiddleware,
  authorize("ADMIN"),
  createRechargeOrderHandler
);
router.post(
  "/recharge/verify",
  authenticate,
  orgMiddleware,
  authorize("ADMIN"),
  verifyRechargePaymentHandler
);
router.get(
  "/recharge/status/:orderId",
  authenticate,
  orgMiddleware,
  authorize("ADMIN"),
  checkRechargeOrderStatusHandler
);

// ---------- Super Admin Wallet Routes ----------
router.get(
  "/super-admin/org/:orgId",
  authenticate,
  requireSuperAdmin,
  superAdminGetOrgWalletHandler
);
router.post(
  "/super-admin/adjust",
  authenticate,
  requireSuperAdmin,
  superAdminAdjustWalletHandler
);

export default router;
