-- AlterTable
ALTER TABLE "public"."Organization" ADD COLUMN IF NOT EXISTS "emailAddonEnabled" BOOLEAN NOT NULL DEFAULT false;
