-- AlterTable
ALTER TABLE "public"."OrgEmailConfig" ADD COLUMN IF NOT EXISTS "addonEnabled" BOOLEAN NOT NULL DEFAULT false;
