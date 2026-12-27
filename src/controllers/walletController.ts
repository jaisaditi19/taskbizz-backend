// src/controllers/walletController.ts
import type { Request, Response } from "express";
import crypto from "crypto";
import { razorpay } from "../config/razorpay";
import { getOrgPrisma, getCorePrisma } from "../di/container";
import {
  getWalletBalance,
  creditWallet,
  deductWallet,
} from "../services/walletService";
import {
  rupeesToPaise,
  paiseToRupees,
  paiseToCredits,
  creditsToPaise,
  formatCredits,
  WALLET_CREDIT_RATES,
  CREDITS_PER_RUPEE,
} from "../config/walletRates";
import { getSocketIO } from "../realtime/socket";

async function resolveOrgPrisma(req: Request) {
  const maybe = (req as any).orgPrisma;
  if (maybe) return maybe;
  const orgId = (req.user as any)?.orgId;
  if (!orgId) throw new Error("Organization ID required");
  return await getOrgPrisma(orgId);
}

/**
 * GET /api/wallet/balance
 * Returns the current organization's wallet balance
 */
export async function getWalletBalanceHandler(req: Request, res: Response) {
  try {
    const orgPrisma = await resolveOrgPrisma(req);
    const balance = await getWalletBalance(orgPrisma);
    return res.json({ ok: true, ...balance, rates: WALLET_CREDIT_RATES });
  } catch (err: any) {
    console.error("getWalletBalanceHandler error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to get wallet balance" });
  }
}

/**
 * GET /api/wallet/transactions
 * Returns paginated ledger of wallet transactions
 */
export async function getWalletTransactionsHandler(req: Request, res: Response) {
  try {
    const orgPrisma = await resolveOrgPrisma(req);
    const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string, 10) || 20));
    const skip = (page - 1) * limit;

    const service = req.query.service as string | undefined;
    const type = req.query.type as "CREDIT" | "DEBIT" | undefined;

    const where: any = {};
    if (service) where.service = service;
    if (type) where.type = type;

    const [total, items] = await Promise.all([
      orgPrisma.walletTransaction.count({ where }),
      orgPrisma.walletTransaction.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
    ]);

    const formatted = items.map((tx: any) => ({
      ...tx,
      amountCredits: paiseToCredits(tx.amountPaise),
      balanceAfterCredits: paiseToCredits(tx.balanceAfter),
    }));

    return res.json({
      ok: true,
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      items: formatted,
    });
  } catch (err: any) {
    console.error("getWalletTransactionsHandler error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to fetch transactions" });
  }
}

/**
 * POST /api/wallet/recharge/create-order
 * Initiates Razorpay order for wallet top-up
 */
export async function createRechargeOrderHandler(req: Request, res: Response) {
  try {
    const orgId = (req.user as any)?.orgId;
    const userId = (req.user as any)?.id;
    if (!orgId) return res.status(400).json({ ok: false, message: "Org ID required" });

    const creditsParam = req.body.credits !== undefined ? parseFloat(req.body.credits) : NaN;
    const amountParam = req.body.amount !== undefined ? parseFloat(req.body.amount) : NaN;

    let amountPaise = 0;
    if (!isNaN(creditsParam) && creditsParam > 0) {
      amountPaise = creditsToPaise(creditsParam);
    } else if (!isNaN(amountParam) && amountParam > 0) {
      amountPaise = rupeesToPaise(amountParam);
    }

    if (!amountPaise || amountPaise < 100) {
      return res.status(400).json({
        ok: false,
        message: `Minimum recharge is ${CREDITS_PER_RUPEE} credits (₹1)`,
      });
    }

    if (amountPaise > rupeesToPaise(100000)) {
      return res.status(400).json({
        ok: false,
        message: "Maximum single recharge amount is ₹1,00,000",
      });
    }

    const order = await razorpay.orders.create({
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
      credits: paiseToCredits(amountPaise),
      currency: order.currency,
      keyId: process.env.RAZORPAY_KEY_ID,
    });
  } catch (err: any) {
    console.error("createRechargeOrderHandler error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to create recharge order" });
  }
}

/**
 * POST /api/wallet/recharge/verify
 * Verifies Razorpay payment signature and credits the wallet
 */
export async function verifyRechargePaymentHandler(req: Request, res: Response) {
  try {
    const razorpayOrderId =
      req.body.razorpayOrderId || req.body.razorpay_order_id;
    const razorpayPaymentId =
      req.body.razorpayPaymentId || req.body.razorpay_payment_id;
    const razorpaySignature =
      req.body.razorpaySignature || req.body.razorpay_signature;
    const orgId = (req.user as any)?.orgId;
    const userId = (req.user as any)?.id;

    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      return res.status(400).json({ ok: false, message: "Missing Razorpay payment parameters" });
    }

    const secret = process.env.RAZORPAY_SECRET as string;
    const expectedSignature = crypto
      .createHmac("sha256", secret)
      .update(`${razorpayOrderId}|${razorpayPaymentId}`)
      .digest("hex");

    if (expectedSignature !== razorpaySignature) {
      return res.status(400).json({ ok: false, message: "Invalid payment signature" });
    }

    // Fetch order from Razorpay to verify exact amount
    const rzpOrder = await razorpay.orders.fetch(razorpayOrderId);
    const amountPaise = Number(rzpOrder.amount);

    const orgPrisma = await resolveOrgPrisma(req);

    // Idempotency guard: avoid double-crediting if status polling already credited this payment
    const existingTx = await orgPrisma.walletTransaction.findFirst({
      where: { referenceId: razorpayPaymentId, service: "WALLET_RECHARGE" },
    });
    if (existingTx) {
      const current = await getWalletBalance(orgPrisma);
      return res.json({
        ok: true,
        message: "Wallet already credited for this payment",
        balanceCredits: current.balanceCredits,
        balancePaise: current.balancePaise,
      });
    }

    // 1. Credit the wallet in tenant Org DB
    const { wallet, balanceCredits } = await creditWallet(orgPrisma, {
      amountPaise,
      service: "WALLET_RECHARGE",
      referenceId: razorpayPaymentId,
      description: `Recharge of ${formatCredits(amountPaise)} (₹${paiseToRupees(amountPaise)}) via Razorpay`,
      metadata: {
        razorpayOrderId,
        razorpayPaymentId,
        creditedByUserId: userId,
        creditsAdded: paiseToCredits(amountPaise),
      },
    });

    // 2. Also record in Core DB Payment table for accounting/tax invoices
    try {
      const corePrisma = getCorePrisma();
      await corePrisma.payment.create({
        data: {
          userId: userId || null,
          razorpayOrderId,
          razorpayPaymentId,
          amount: paiseToRupees(amountPaise),
          currency: "INR",
          status: "SUCCESS",
          meta: {
            purpose: "WALLET_RECHARGE",
            orgId,
          },
        },
      });
    } catch (paymentErr) {
      console.warn("Failed to record Core DB payment record (non-fatal):", paymentErr);
    }

    // 3. Broadcast real-time balance update to users in the organization room
    const io = getSocketIO();
    if (io) {
      io.to(`org:${orgId}`).emit("wallet:updated", {
        orgId,
        balancePaise: wallet.balancePaise,
        balanceCredits,
      });
    }

    return res.json({
      ok: true,
      message: `Wallet recharged successfully with ${formatCredits(amountPaise)}`,
      balanceCredits,
      creditsAdded: paiseToCredits(amountPaise),
      balancePaise: wallet.balancePaise,
    });
  } catch (err: any) {
    console.error("verifyRechargePaymentHandler error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to verify recharge" });
  }
}

/**
 * GET /api/wallet/recharge/status/:orderId
 * Fallback poll endpoint for UPI QR payments when Razorpay's frontend modal hangs.
 * Checks Razorpay directly and credits the wallet idempotently if captured/paid.
 */
export async function checkRechargeOrderStatusHandler(req: Request, res: Response) {
  try {
    const { orderId } = req.params;
    const orgId = (req.user as any)?.orgId;
    const userId = (req.user as any)?.id;

    if (!orderId) {
      return res.status(400).json({ ok: false, message: "orderId is required" });
    }

    const rzpOrder = await razorpay.orders.fetch(orderId);
    const paymentsResp = await (razorpay.orders as any).fetchPayments(orderId);
    const payments: any[] = paymentsResp?.items || [];

    const capturedPayment = payments.find(
      (p) => p.status === "captured" || p.status === "authorized"
    );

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
      const current = await getWalletBalance(orgPrisma);
      return res.json({
        ok: true,
        paid: true,
        alreadyCredited: true,
        balanceCredits: current.balanceCredits,
        balancePaise: current.balancePaise,
      });
    }

    const { wallet, balanceCredits } = await creditWallet(orgPrisma, {
      amountPaise,
      service: "WALLET_RECHARGE",
      referenceId: paymentId,
      description: `Recharge of ${formatCredits(amountPaise)} (₹${paiseToRupees(amountPaise)}) via Razorpay`,
      metadata: {
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        creditedByUserId: userId,
        creditsAdded: paiseToCredits(amountPaise),
        source: "status_poll",
      },
    });

    try {
      const corePrisma = getCorePrisma();
      await corePrisma.payment.create({
        data: {
          userId: userId || null,
          razorpayOrderId: orderId,
          razorpayPaymentId: paymentId,
          amount: paiseToRupees(amountPaise),
          currency: "INR",
          status: "SUCCESS",
          meta: {
            purpose: "WALLET_RECHARGE",
            orgId,
          },
        },
      });
    } catch (paymentErr) {
      console.warn("Failed to record Core DB payment record (non-fatal):", paymentErr);
    }

    const io = getSocketIO();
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
      creditsAdded: paiseToCredits(amountPaise),
      balancePaise: wallet.balancePaise,
    });
  } catch (err: any) {
    console.error("checkRechargeOrderStatusHandler error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to check recharge status" });
  }
}

/**
 * Super Admin Endpoint: View any organization's wallet & transactions
 * GET /api/wallet/super-admin/org/:orgId
 */
export async function superAdminGetOrgWalletHandler(req: Request, res: Response) {
  try {
    const orgId = req.params.orgId;
    if (!orgId) return res.status(400).json({ ok: false, message: "orgId required" });

    const orgPrisma = (await getOrgPrisma(orgId)) as any;
    const balance = await getWalletBalance(orgPrisma);

    const recentTransactions = await orgPrisma.walletTransaction.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    const formatted = recentTransactions.map((tx: any) => ({
      ...tx,
      amountCredits: paiseToCredits(tx.amountPaise),
      balanceAfterCredits: paiseToCredits(tx.balanceAfter),
    }));

    return res.json({
      ok: true,
      orgId,
      balance,
      recentTransactions: formatted,
    });
  } catch (err: any) {
    console.error("superAdminGetOrgWalletHandler error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to fetch org wallet" });
  }
}

/**
 * Super Admin Endpoint: Manual credit or adjustment
 * POST /api/wallet/super-admin/adjust
 */
export async function superAdminAdjustWalletHandler(req: Request, res: Response) {
  try {
    const { orgId, amountCredits, amountRupees, type, reason } = req.body;
    const hasCredits = amountCredits !== undefined && amountCredits !== null && amountCredits !== "";
    const hasRupees = amountRupees !== undefined && amountRupees !== null && amountRupees !== "";
    if (!orgId || (!hasCredits && !hasRupees) || !type || !reason) {
      return res.status(400).json({ ok: false, message: "Missing required adjustment fields" });
    }

    const orgPrisma = (await getOrgPrisma(orgId)) as any;
    const amountPaise = hasCredits
      ? creditsToPaise(Number(amountCredits))
      : rupeesToPaise(Number(amountRupees));
    const adminEmail = (req.user as any)?.email;

    let result;
    if (type === "CREDIT") {
      result = await creditWallet(orgPrisma, {
        amountPaise,
        service: "ADMIN_ADJUSTMENT",
        description: `Admin Credit: ${reason} (by ${adminEmail})`,
        metadata: { adminEmail, reason },
      });
    } else {
      result = await deductWallet(orgPrisma, {
        amountPaise,
        service: "ADMIN_ADJUSTMENT",
        description: `Admin Debit: ${reason} (by ${adminEmail})`,
        metadata: { adminEmail, reason },
      });
    }

    return res.json({
      ok: true,
      message: `Wallet adjustment of ${formatCredits(amountPaise)} applied.`,
      newBalanceCredits: result.balanceCredits,
    });
  } catch (err: any) {
    console.error("superAdminAdjustWalletHandler error:", err);
    return res.status(500).json({ ok: false, message: err.message || "Failed to adjust wallet" });
  }
}
