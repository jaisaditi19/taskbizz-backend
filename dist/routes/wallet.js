"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// src/routes/wallet.ts
const express_1 = require("express");
const auth_1 = require("../middlewares/auth");
const orgMiddleware_1 = require("../middlewares/orgMiddleware");
const authorize_1 = require("../middlewares/authorize");
const requireSuperAdmin_1 = require("../middlewares/requireSuperAdmin");
const walletController_1 = require("../controllers/walletController");
const router = (0, express_1.Router)();
// ---------- Tenant Wallet Routes (Protected) ----------
router.get("/balance", auth_1.authenticate, orgMiddleware_1.orgMiddleware, walletController_1.getWalletBalanceHandler);
router.get("/transactions", auth_1.authenticate, orgMiddleware_1.orgMiddleware, walletController_1.getWalletTransactionsHandler);
router.post("/recharge/create-order", auth_1.authenticate, orgMiddleware_1.orgMiddleware, (0, authorize_1.authorize)("ADMIN"), walletController_1.createRechargeOrderHandler);
router.post("/recharge/verify", auth_1.authenticate, orgMiddleware_1.orgMiddleware, (0, authorize_1.authorize)("ADMIN"), walletController_1.verifyRechargePaymentHandler);
router.get("/recharge/status/:orderId", auth_1.authenticate, orgMiddleware_1.orgMiddleware, (0, authorize_1.authorize)("ADMIN"), walletController_1.checkRechargeOrderStatusHandler);
// ---------- Super Admin Wallet Routes ----------
router.get("/super-admin/org/:orgId", auth_1.authenticate, requireSuperAdmin_1.requireSuperAdmin, walletController_1.superAdminGetOrgWalletHandler);
router.post("/super-admin/adjust", auth_1.authenticate, requireSuperAdmin_1.requireSuperAdmin, walletController_1.superAdminAdjustWalletHandler);
exports.default = router;
