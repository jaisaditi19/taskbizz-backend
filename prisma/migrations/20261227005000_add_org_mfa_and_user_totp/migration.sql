-- AlterTable Organization
ALTER TABLE "public"."Organization" ADD COLUMN IF NOT EXISTS "mfaEnforced" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable User
ALTER TABLE "public"."User" ADD COLUMN IF NOT EXISTS "twoFactorEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "public"."User" ADD COLUMN IF NOT EXISTS "twoFactorSecretEnc" TEXT;
ALTER TABLE "public"."User" ADD COLUMN IF NOT EXISTS "twoFactorPendingSecretEnc" TEXT;
ALTER TABLE "public"."User" ADD COLUMN IF NOT EXISTS "twoFactorBackupCodes" JSONB;
