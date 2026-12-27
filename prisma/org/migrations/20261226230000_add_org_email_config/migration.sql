-- CreateTable
CREATE TABLE IF NOT EXISTS "public"."OrgEmailConfig" (
    "id" TEXT NOT NULL,
    "addonEnabled" BOOLEAN NOT NULL DEFAULT false,
    "isEnabled" BOOLEAN NOT NULL DEFAULT false,
    "provider" TEXT NOT NULL DEFAULT 'CUSTOM_SMTP',
    "fromName" TEXT NOT NULL,
    "fromEmail" TEXT NOT NULL,
    "replyTo" TEXT,
    "smtpHost" TEXT NOT NULL,
    "smtpPort" INTEGER NOT NULL DEFAULT 465,
    "smtpSecure" BOOLEAN NOT NULL DEFAULT true,
    "smtpUser" TEXT NOT NULL,
    "smtpPassEncrypted" TEXT NOT NULL,
    "lastVerifiedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrgEmailConfig_pkey" PRIMARY KEY ("id")
);

-- Ensure column exists if table was already created
ALTER TABLE "public"."OrgEmailConfig" ADD COLUMN IF NOT EXISTS "addonEnabled" BOOLEAN NOT NULL DEFAULT false;
