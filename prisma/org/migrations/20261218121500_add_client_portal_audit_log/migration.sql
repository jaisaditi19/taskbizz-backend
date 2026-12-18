-- CreateTable
CREATE TABLE IF NOT EXISTS "public"."ClientPortalAuditLog" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "resourceType" TEXT,
    "resourceId" TEXT,
    "details" JSONB,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClientPortalAuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ClientPortalAuditLog_clientId_createdAt_idx" ON "public"."ClientPortalAuditLog"("clientId", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ClientPortalAuditLog_action_createdAt_idx" ON "public"."ClientPortalAuditLog"("action", "createdAt");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'ClientPortalAuditLog_clientId_fkey'
    ) THEN
        ALTER TABLE "public"."ClientPortalAuditLog"
        ADD CONSTRAINT "ClientPortalAuditLog_clientId_fkey"
        FOREIGN KEY ("clientId") REFERENCES "public"."Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
