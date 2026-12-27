"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.InsufficientBalanceError = void 0;
exports.getOrCreateOrgWallet = getOrCreateOrgWallet;
exports.getWalletBalance = getWalletBalance;
exports.deductWallet = deductWallet;
exports.creditWallet = creditWallet;
exports.refundWallet = refundWallet;
// src/services/walletService.ts
const walletRates_1 = require("../config/walletRates");
class InsufficientBalanceError extends Error {
    constructor(availablePaise, requiredPaise) {
        const available = (0, walletRates_1.formatCredits)(availablePaise);
        const required = (0, walletRates_1.formatCredits)(requiredPaise);
        super(`Insufficient wallet credits. Available: ${available}, Required: ${required}. Please recharge your wallet.`);
        this.name = "InsufficientBalanceError";
        this.availablePaise = availablePaise;
        this.requiredPaise = requiredPaise;
        this.availableCredits = (0, walletRates_1.paiseToCredits)(availablePaise);
        this.requiredCredits = (0, walletRates_1.paiseToCredits)(requiredPaise);
    }
}
exports.InsufficientBalanceError = InsufficientBalanceError;
/**
 * Ensures an organization has a wallet initialized.
 */
async function getOrCreateOrgWallet(orgPrisma) {
    let wallet = await orgPrisma.wallet.findFirst();
    if (!wallet) {
        wallet = await orgPrisma.wallet.create({
            data: {
                balancePaise: 0,
                currency: "INR",
                lowBalanceAlertAt: 5000, // ₹50.00
            },
        });
    }
    return wallet;
}
/**
 * Returns formatted wallet balance and status in credits.
 */
async function getWalletBalance(orgPrisma) {
    const wallet = await getOrCreateOrgWallet(orgPrisma);
    return {
        id: wallet.id,
        balancePaise: wallet.balancePaise,
        balanceCredits: (0, walletRates_1.paiseToCredits)(wallet.balancePaise),
        creditsPerRupee: walletRates_1.CREDITS_PER_RUPEE,
        currency: "CREDITS",
        lowBalanceAlertAt: wallet.lowBalanceAlertAt,
        lowBalanceAlertCredits: (0, walletRates_1.paiseToCredits)(wallet.lowBalanceAlertAt),
        isLowBalance: wallet.balancePaise <= wallet.lowBalanceAlertAt,
        isZeroBalance: wallet.balancePaise <= 0,
    };
}
/**
 * Atomically checks balance, deducts cost, and writes an immutable ledger entry.
 */
async function deductWallet(orgPrisma, params) {
    const { amountPaise, service, clientId, taskId, userId, referenceId, description, metadata, } = params;
    return await orgPrisma.$transaction(async (tx) => {
        let wallet = await tx.wallet.findFirst();
        if (!wallet) {
            wallet = await tx.wallet.create({
                data: { balancePaise: 0 },
            });
        }
        if (wallet.balancePaise < amountPaise) {
            throw new InsufficientBalanceError(wallet.balancePaise, amountPaise);
        }
        const updatedWallet = await tx.wallet.update({
            where: { id: wallet.id },
            data: {
                balancePaise: { decrement: amountPaise },
            },
        });
        const transaction = await tx.walletTransaction.create({
            data: {
                walletId: wallet.id,
                type: "DEBIT",
                service,
                amountPaise,
                balanceAfter: updatedWallet.balancePaise,
                clientId: clientId ?? null,
                taskId: taskId ?? null,
                userId: userId ?? null,
                referenceId: referenceId ?? null,
                description: description ?? null,
                metadata: metadata ?? undefined,
            },
        });
        return {
            wallet: updatedWallet,
            transaction,
            balanceCredits: (0, walletRates_1.paiseToCredits)(updatedWallet.balancePaise),
        };
    });
}
/**
 * Credits the wallet balance and records the transaction in the ledger.
 */
async function creditWallet(orgPrisma, params) {
    const { amountPaise, service = "WALLET_RECHARGE", referenceId, description, metadata, } = params;
    return await orgPrisma.$transaction(async (tx) => {
        let wallet = await tx.wallet.findFirst();
        if (!wallet) {
            wallet = await tx.wallet.create({
                data: { balancePaise: 0 },
            });
        }
        const updatedWallet = await tx.wallet.update({
            where: { id: wallet.id },
            data: {
                balancePaise: { increment: amountPaise },
            },
        });
        const transaction = await tx.walletTransaction.create({
            data: {
                walletId: wallet.id,
                type: "CREDIT",
                service,
                amountPaise,
                balanceAfter: updatedWallet.balancePaise,
                referenceId: referenceId ?? null,
                description: description ?? null,
                metadata: metadata ?? undefined,
            },
        });
        return {
            wallet: updatedWallet,
            transaction,
            balanceCredits: (0, walletRates_1.paiseToCredits)(updatedWallet.balancePaise),
        };
    });
}
/**
 * Refunds money back to the wallet if an external upstream provider failed.
 */
async function refundWallet(orgPrisma, params) {
    return await creditWallet(orgPrisma, {
        amountPaise: params.amountPaise,
        service: "REFUND",
        referenceId: params.referenceId,
        description: `Refund: ${params.reason}`,
        metadata: params.metadata,
    });
}
