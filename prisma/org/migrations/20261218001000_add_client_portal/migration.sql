-- AlterTable
ALTER TABLE "public"."Client" ADD COLUMN IF NOT EXISTS "portalEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "public"."Client" ADD COLUMN IF NOT EXISTS "portalOtpHash" TEXT;
ALTER TABLE "public"."Client" ADD COLUMN IF NOT EXISTS "portalOtpExpires" TIMESTAMP(3);
ALTER TABLE "public"."Client" ADD COLUMN IF NOT EXISTS "portalOtpSentAt" TIMESTAMP(3);
ALTER TABLE "public"."Client" ADD COLUMN IF NOT EXISTS "portalLastLoginAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE IF NOT EXISTS "public"."ClientDocument" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "taskId" TEXT,
    "fileName" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "mimeType" TEXT NOT NULL,
    "spacesKey" TEXT NOT NULL,
    "uploadedBy" TEXT NOT NULL DEFAULT 'CLIENT',
    "category" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientDocument_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ClientDocument_clientId_createdAt_idx" ON "public"."ClientDocument"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ClientDocument_taskId_idx" ON "public"."ClientDocument"("taskId");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ClientDocument_clientId_fkey'
    ) THEN
        ALTER TABLE "public"."ClientDocument"
        ADD CONSTRAINT "ClientDocument_clientId_fkey"
        FOREIGN KEY ("clientId") REFERENCES "public"."Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
