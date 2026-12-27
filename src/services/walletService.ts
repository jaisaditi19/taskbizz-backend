// src/services/walletService.ts
import {
  CREDITS_PER_RUPEE,
  paiseToCredits,
  formatCredits,
} from "../config/walletRates";

export class InsufficientBalanceError extends Error {
  availablePaise: number;
  requiredPaise: number;
  availableCredits: number;
  requiredCredits: number;

  constructor(availablePaise: number, requiredPaise: number) {
    const available = formatCredits(availablePaise);
    const required = formatCredits(requiredPaise);
    super(
      `Insufficient wallet credits. Available: ${available}, Required: ${required}. Please recharge your wallet.`
    );
    this.name = "InsufficientBalanceError";
    this.availablePaise = availablePaise;
    this.requiredPaise = requiredPaise;
    this.availableCredits = paiseToCredits(availablePaise);
    this.requiredCredits = paiseToCredits(requiredPaise);
  }
}

export type DeductWalletParams = {
  amountPaise: number;
  service:
    | "GST_LOOKUP"
    | "GST_RETURNS_FETCH"
    | "GST_BULK_SYNC"
    | "WHATSAPP_NOTIFICATION"
    | "ADMIN_ADJUSTMENT";
  clientId?: string | null;
  taskId?: string | null;
  userId?: string | null;
  referenceId?: string | null;
  description?: string | null;
  metadata?: Record<string, any> | null;
};

export type CreditWalletParams = {
  amountPaise: number;
  service?: "WALLET_RECHARGE" | "REFUND" | "ADMIN_ADJUSTMENT";
  referenceId?: string | null;
  description?: string | null;
  metadata?: Record<string, any> | null;
};

/**
 * Ensures an organization has a wallet initialized.
 */
export async function getOrCreateOrgWallet(orgPrisma: any) {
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
export async function getWalletBalance(orgPrisma: any) {
  const wallet = await getOrCreateOrgWallet(orgPrisma);
  return {
    id: wallet.id,
    balancePaise: wallet.balancePaise,
    balanceCredits: paiseToCredits(wallet.balancePaise),
    creditsPerRupee: CREDITS_PER_RUPEE,
    currency: "CREDITS",
    lowBalanceAlertAt: wallet.lowBalanceAlertAt,
    lowBalanceAlertCredits: paiseToCredits(wallet.lowBalanceAlertAt),
    isLowBalance: wallet.balancePaise <= wallet.lowBalanceAlertAt,
    isZeroBalance: wallet.balancePaise <= 0,
  };
}

/**
 * Atomically checks balance, deducts cost, and writes an immutable ledger entry.
 */
export async function deductWallet(orgPrisma: any, params: DeductWalletParams) {
  const {
    amountPaise,
    service,
    clientId,
    taskId,
    userId,
    referenceId,
    description,
    metadata,
  } = params;

  return await orgPrisma.$transaction(async (tx: any) => {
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
      balanceCredits: paiseToCredits(updatedWallet.balancePaise),
    };
  });
}

/**
 * Credits the wallet balance and records the transaction in the ledger.
 */
export async function creditWallet(orgPrisma: any, params: CreditWalletParams) {
  const {
    amountPaise,
    service = "WALLET_RECHARGE",
    referenceId,
    description,
    metadata,
  } = params;

  return await orgPrisma.$transaction(async (tx: any) => {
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
      balanceCredits: paiseToCredits(updatedWallet.balancePaise),
    };
  });
}

/**
 * Refunds money back to the wallet if an external upstream provider failed.
 */
export async function refundWallet(
  orgPrisma: any,
  params: {
    amountPaise: number;
    referenceId?: string | null;
    reason: string;
    metadata?: Record<string, any>;
  }
) {
  return await creditWallet(orgPrisma, {
    amountPaise: params.amountPaise,
    service: "REFUND",
    referenceId: params.referenceId,
    description: `Refund: ${params.reason}`,
    metadata: params.metadata,
  });
}
