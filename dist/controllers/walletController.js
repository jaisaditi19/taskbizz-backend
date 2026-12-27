"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getWalletBalanceHandler = getWalletBalanceHandler;
exports.getWalletTransactionsHandler = getWalletTransactionsHandler;
exports.createRechargeOrderHandler = createRechargeOrderHandler;
exports.verifyRechargePaymentHandler = verifyRechargePaymentHandler;
exports.checkRechargeOrderStatusHandler = checkRechargeOrderStatusHandler;
exports.superAdminGetOrgWalletHandler = superAdminGetOrgWalletHandler;
exports.superAdminAdjustWalletHandler = superAdminAdjustWalletHandler;
const crypto_1 = __importDefault(require("crypto"));
const razorpay_1 = require("../config/razorpay");
const container_1 = require("../di/container");
const walletService_1 = require("../services/walletService");
const walletRates_1 = require("../config/walletRates");
const socket_1 = require("../realtime/socket");
async function resolveOrgPrisma(req) {
    const maybe = req.orgPrisma;
    if (maybe)
        return maybe;
    const orgId = req.user?.orgId;
    if (!orgId)
        throw new Error("Organization ID required");
    return await (0, container_1.getOrgPrisma)(orgId);
}
/**
 * GET /api/wallet/balance
 * Returns the current organization's wallet balance
 */
async function getWalletBalanceHandler(req, res) {
    try {
        const orgPrisma = await resolveOrgPrisma(req);
        const balance = await (0, walletService_1.getWalletBalance)(orgPrisma);
        return res.json({ ok: true, ...balance, rates: walletRates_1.WALLET_CREDIT_RATES });
    }
    catch (err) {
        console.error("getWalletBalanceHandler error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to get wallet balance" });
    }
}
/**
 * GET /api/wallet/transactions
 * Returns paginated ledger of wallet transactions
 */
async function getWalletTransactionsHandler(req, res) {
    try {
        const orgPrisma = await resolveOrgPrisma(req);
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
        const skip = (page - 1) * limit;
        const service = req.query.service;
        const type = req.query.type;
        const where = {};
        if (service)
            where.service = service;
        if (type)
            where.type = type;
        const [total, items] = await Promise.all([
            orgPrisma.walletTransaction.count({ where }),
            orgPrisma.walletTransaction.findMany({
                where,
                orderBy: { createdAt: "desc" },
                skip,
                take: limit,
            }),
        ]);
        const formatted = items.map((tx) => ({
            ...tx,
            amountCredits: (0, walletRates_1.paiseToCredits)(tx.amountPaise),
            balanceAfterCredits: (0, walletRates_1.paiseToCredits)(tx.balanceAfter),
        }));
        return res.json({
            ok: true,
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
            items: formatted,
        });
    }
    catch (err) {
        console.error("getWalletTransactionsHandler error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to fetch transactions" });
    }
}
/**
 * POST /api/wallet/recharge/create-order
 * Initiates Razorpay order for wallet top-up
 */
async function createRechargeOrderHandler(req, res) {
    try {
        const orgId = req.user?.orgId;
        const userId = req.user?.id;
        if (!orgId)
            return res.status(400).json({ ok: false, message: "Org ID required" });
        const creditsParam = req.body.credits !== undefined ? parseFloat(req.body.credits) : NaN;
        const amountParam = req.body.amount !== undefined ? parseFloat(req.body.amount) : NaN;
        let amountPaise = 0;
        if (!isNaN(creditsParam) && creditsParam > 0) {
            amountPaise = (0, walletRates_1.creditsToPaise)(creditsParam);
        }
        else if (!isNaN(amountParam) && amountParam > 0) {
            amountPaise = (0, walletRates_1.rupeesToPaise)(amountParam);
        }
        if (!amountPaise || amountPaise < 100) {
            return res.status(400).json({
                ok: false,
                message: `Minimum recharge is ${walletRates_1.CREDITS_PER_RUPEE} credits (₹1)`,
            });
        }
        if (amountPaise > (0, walletRates_1.rupeesToPaise)(100000)) {
            return res.status(400).json({
                ok: false,
                message: "Maximum single recharge amount is ₹1,00,000",
            });
        }
        const order = await razorpay_1.razorpay.orders.create({
            amount: amountPaise,
            currency: "INR",
            receipt: `w_rcg_${orgId.slice(0, 8)}_${Date.now()}`,
            notes: {
                orgId,
                userId: userId || "",
                purpose: "WALLET_RECHARGE",
            },
        });
        return res.json({
            ok: true,
            orderId: order.id,
            amountPaise,
            credits: (0, walletRates_1.paiseToCredits)(amountPaise),
            currency: order.currency,
            keyId: process.env.RAZORPAY_KEY_ID,
        });
    }
    catch (err) {
        console.error("createRechargeOrderHandler error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to create recharge order" });
    }
}
/**
 * POST /api/wallet/recharge/verify
 * Verifies Razorpay payment signature and credits the wallet
 */
async function verifyRechargePaymentHandler(req, res) {
    try {
        const razorpayOrderId = req.body.razorpayOrderId || req.body.razorpay_order_id;
        const razorpayPaymentId = req.body.razorpayPaymentId || req.body.razorpay_payment_id;
        const razorpaySignature = req.body.razorpaySignature || req.body.razorpay_signature;
        const orgId = req.user?.orgId;
        const userId = req.user?.id;
        if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
            return res.status(400).json({ ok: false, message: "Missing Razorpay payment parameters" });
        }
        const secret = process.env.RAZORPAY_SECRET;
        const expectedSignature = crypto_1.default
            .createHmac("sha256", secret)
            .update(`${razorpayOrderId}|${razorpayPaymentId}`)
            .digest("hex");
        if (expectedSignature !== razorpaySignature) {
            return res.status(400).json({ ok: false, message: "Invalid payment signature" });
        }
        // Fetch order from Razorpay to verify exact amount
        const rzpOrder = await razorpay_1.razorpay.orders.fetch(razorpayOrderId);
        const amountPaise = Number(rzpOrder.amount);
        const orgPrisma = await resolveOrgPrisma(req);
        // Idempotency guard: avoid double-crediting if status polling already credited this payment
        const existingTx = await orgPrisma.walletTransaction.findFirst({
            where: { referenceId: razorpayPaymentId, service: "WALLET_RECHARGE" },
        });
        if (existingTx) {
            const current = await (0, walletService_1.getWalletBalance)(orgPrisma);
            return res.json({
                ok: true,
                message: "Wallet already credited for this payment",
                balanceCredits: current.balanceCredits,
                balancePaise: current.balancePaise,
            });
        }
        // 1. Credit the wallet in tenant Org DB
        const { wallet, balanceCredits } = await (0, walletService_1.creditWallet)(orgPrisma, {
            amountPaise,
            service: "WALLET_RECHARGE",
            referenceId: razorpayPaymentId,
            description: `Recharge of ${(0, walletRates_1.formatCredits)(amountPaise)} (₹${(0, walletRates_1.paiseToRupees)(amountPaise)}) via Razorpay`,
            metadata: {
                razorpayOrderId,
                razorpayPaymentId,
                creditedByUserId: userId,
                creditsAdded: (0, walletRates_1.paiseToCredits)(amountPaise),
            },
        });
        // 2. Also record in Core DB Payment table for accounting/tax invoices
        try {
            const corePrisma = (0, container_1.getCorePrisma)();
            await corePrisma.payment.create({
                data: {
                    userId: userId || null,
                    razorpayOrderId,
                    razorpayPaymentId,
                    amount: (0, walletRates_1.paiseToRupees)(amountPaise),
                    currency: "INR",
                    status: "SUCCESS",
                    meta: {
                        purpose: "WALLET_RECHARGE",
                        orgId,
                    },
                },
            });
        }
        catch (paymentErr) {
            console.warn("Failed to record Core DB payment record (non-fatal):", paymentErr);
        }
        // 3. Broadcast real-time balance update to users in the organization room
        const io = (0, socket_1.getSocketIO)();
        if (io) {
            io.to(`org:${orgId}`).emit("wallet:updated", {
                orgId,
                balancePaise: wallet.balancePaise,
                balanceCredits,
            });
        }
        return res.json({
            ok: true,
            message: `Wallet recharged successfully with ${(0, walletRates_1.formatCredits)(amountPaise)}`,
            balanceCredits,
            creditsAdded: (0, walletRates_1.paiseToCredits)(amountPaise),
            balancePaise: wallet.balancePaise,
        });
    }
    catch (err) {
        console.error("verifyRechargePaymentHandler error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to verify recharge" });
    }
}
/**
 * GET /api/wallet/recharge/status/:orderId
 * Fallback poll endpoint for UPI QR payments when Razorpay's frontend modal hangs.
 * Checks Razorpay directly and credits the wallet idempotently if captured/paid.
 */
async function checkRechargeOrderStatusHandler(req, res) {
    try {
        const { orderId } = req.params;
        const orgId = req.user?.orgId;
        const userId = req.user?.id;
        if (!orderId) {
            return res.status(400).json({ ok: false, message: "orderId is required" });
        }
        const rzpOrder = await razorpay_1.razorpay.orders.fetch(orderId);
        const paymentsResp = await razorpay_1.razorpay.orders.fetchPayments(orderId);
        const payments = paymentsResp?.items || [];
        const capturedPayment = payments.find((p) => p.status === "captured" || p.status === "authorized");
        if (!capturedPayment && rzpOrder.status !== "paid") {
            return res.json({
                ok: true,
                paid: false,
                orderStatus: rzpOrder.status,
            });
        }
        const orgPrisma = await resolveOrgPrisma(req);
        const paymentId = capturedPayment?.id || `order_${orderId}`;
        const amountPaise = Number(capturedPayment?.amount ?? rzpOrder.amount);
        const existingTx = await orgPrisma.walletTransaction.findFirst({
            where: { referenceId: paymentId, service: "WALLET_RECHARGE" },
        });
        if (existingTx) {
            const current = await (0, walletService_1.getWalletBalance)(orgPrisma);
            return res.json({
                ok: true,
                paid: true,
                alreadyCredited: true,
                balanceCredits: current.balanceCredits,
                balancePaise: current.balancePaise,
            });
        }
        const { wallet, balanceCredits } = await (0, walletService_1.creditWallet)(orgPrisma, {
            amountPaise,
            service: "WALLET_RECHARGE",
            referenceId: paymentId,
            description: `Recharge of ${(0, walletRates_1.formatCredits)(amountPaise)} (₹${(0, walletRates_1.paiseToRupees)(amountPaise)}) via Razorpay`,
            metadata: {
                razorpayOrderId: orderId,
                razorpayPaymentId: paymentId,
                creditedByUserId: userId,
                creditsAdded: (0, walletRates_1.paiseToCredits)(amountPaise),
                source: "status_poll",
            },
        });
        try {
            const corePrisma = (0, container_1.getCorePrisma)();
            await corePrisma.payment.create({
                data: {
                    userId: userId || null,
                    razorpayOrderId: orderId,
                    razorpayPaymentId: paymentId,
                    amount: (0, walletRates_1.paiseToRupees)(amountPaise),
                    currency: "INR",
                    status: "SUCCESS",
                    meta: {
                        purpose: "WALLET_RECHARGE",
                        orgId,
                    },
                },
            });
        }
        catch (paymentErr) {
            console.warn("Failed to record Core DB payment record (non-fatal):", paymentErr);
        }
        const io = (0, socket_1.getSocketIO)();
        if (io) {
            io.to(`org:${orgId}`).emit("wallet:updated", {
                orgId,
                balancePaise: wallet.balancePaise,
                balanceCredits,
            });
        }
        return res.json({
            ok: true,
            paid: true,
            balanceCredits,
            creditsAdded: (0, walletRates_1.paiseToCredits)(amountPaise),
            balancePaise: wallet.balancePaise,
        });
    }
    catch (err) {
        console.error("checkRechargeOrderStatusHandler error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to check recharge status" });
    }
}
/**
 * Super Admin Endpoint: View any organization's wallet & transactions
 * GET /api/wallet/super-admin/org/:orgId
 */
async function superAdminGetOrgWalletHandler(req, res) {
    try {
        const orgId = req.params.orgId;
        if (!orgId)
            return res.status(400).json({ ok: false, message: "orgId required" });
        const orgPrisma = (await (0, container_1.getOrgPrisma)(orgId));
        const balance = await (0, walletService_1.getWalletBalance)(orgPrisma);
        const recentTransactions = await orgPrisma.walletTransaction.findMany({
            orderBy: { createdAt: "desc" },
            take: 50,
        });
        const formatted = recentTransactions.map((tx) => ({
            ...tx,
            amountCredits: (0, walletRates_1.paiseToCredits)(tx.amountPaise),
            balanceAfterCredits: (0, walletRates_1.paiseToCredits)(tx.balanceAfter),
        }));
        return res.json({
            ok: true,
            orgId,
            balance,
            recentTransactions: formatted,
        });
    }
    catch (err) {
        console.error("superAdminGetOrgWalletHandler error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to fetch org wallet" });
    }
}
/**
 * Super Admin Endpoint: Manual credit or adjustment
 * POST /api/wallet/super-admin/adjust
 */
async function superAdminAdjustWalletHandler(req, res) {
    try {
        const { orgId, amountCredits, amountRupees, type, reason } = req.body;
        const hasCredits = amountCredits !== undefined && amountCredits !== null && amountCredits !== "";
        const hasRupees = amountRupees !== undefined && amountRupees !== null && amountRupees !== "";
        if (!orgId || (!hasCredits && !hasRupees) || !type || !reason) {
            return res.status(400).json({ ok: false, message: "Missing required adjustment fields" });
        }
        const orgPrisma = (await (0, container_1.getOrgPrisma)(orgId));
        const amountPaise = hasCredits
            ? (0, walletRates_1.creditsToPaise)(Number(amountCredits))
            : (0, walletRates_1.rupeesToPaise)(Number(amountRupees));
        const adminEmail = req.user?.email;
        let result;
        if (type === "CREDIT") {
            result = await (0, walletService_1.creditWallet)(orgPrisma, {
                amountPaise,
                service: "ADMIN_ADJUSTMENT",
                description: `Admin Credit: ${reason} (by ${adminEmail})`,
                metadata: { adminEmail, reason },
            });
        }
        else {
            result = await (0, walletService_1.deductWallet)(orgPrisma, {
                amountPaise,
                service: "ADMIN_ADJUSTMENT",
                description: `Admin Debit: ${reason} (by ${adminEmail})`,
                metadata: { adminEmail, reason },
            });
        }
        return res.json({
            ok: true,
            message: `Wallet adjustment of ${(0, walletRates_1.formatCredits)(amountPaise)} applied.`,
            newBalanceCredits: result.balanceCredits,
        });
    }
    catch (err) {
        console.error("superAdminAdjustWalletHandler error:", err);
        return res.status(500).json({ ok: false, message: err.message || "Failed to adjust wallet" });
    }
}
