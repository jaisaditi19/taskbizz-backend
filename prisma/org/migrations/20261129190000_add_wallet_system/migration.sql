-- CreateEnum
CREATE TYPE "public"."WalletTxType" AS ENUM ('CREDIT', 'DEBIT');

-- CreateEnum
CREATE TYPE "public"."WalletServiceType" AS ENUM ('WALLET_RECHARGE', 'GST_LOOKUP', 'GST_RETURNS_FETCH', 'GST_BULK_SYNC', 'WHATSAPP_NOTIFICATION', 'REFUND', 'ADMIN_ADJUSTMENT');

-- CreateTable
CREATE TABLE "public"."Wallet" (
    "id" TEXT NOT NULL,
    "balancePaise" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "lowBalanceAlertAt" INTEGER NOT NULL DEFAULT 5000,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Wallet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."WalletTransaction" (
    "id" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "type" "public"."WalletTxType" NOT NULL,
    "service" "public"."WalletServiceType" NOT NULL,
    "amountPaise" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "clientId" TEXT,
    "taskId" TEXT,
    "userId" TEXT,
    "referenceId" TEXT,
    "description" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WalletTransaction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WalletTransaction_walletId_createdAt_idx" ON "public"."WalletTransaction"("walletId", "createdAt");

-- CreateIndex
CREATE INDEX "WalletTransaction_service_idx" ON "public"."WalletTransaction"("service");

-- CreateIndex
CREATE INDEX "WalletTransaction_clientId_idx" ON "public"."WalletTransaction"("clientId");

-- CreateIndex
CREATE INDEX "WalletTransaction_taskId_idx" ON "public"."WalletTransaction"("taskId");

-- AddForeignKey
ALTER TABLE "public"."WalletTransaction" ADD CONSTRAINT "WalletTransaction_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "public"."Wallet"("id") ON DELETE CASCADE ON UPDATE CASCADE;