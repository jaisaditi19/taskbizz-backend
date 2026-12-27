-- AlterTable OrgEmailConfig (IMAP fields)
ALTER TABLE "public"."OrgEmailConfig" ADD COLUMN IF NOT EXISTS "imapEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "public"."OrgEmailConfig" ADD COLUMN IF NOT EXISTS "imapHost" TEXT;
ALTER TABLE "public"."OrgEmailConfig" ADD COLUMN IF NOT EXISTS "imapPort" INTEGER NOT NULL DEFAULT 993;
ALTER TABLE "public"."OrgEmailConfig" ADD COLUMN IF NOT EXISTS "imapSecure" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "public"."OrgEmailConfig" ADD COLUMN IF NOT EXISTS "lastSyncedUid" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "public"."OrgEmailConfig" ADD COLUMN IF NOT EXISTS "lastSyncedAt" TIMESTAMP(3);

-- CreateEnum
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'InboxThreadStatus') THEN
        CREATE TYPE "public"."InboxThreadStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'ARCHIVED');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'InboxDirection') THEN
        CREATE TYPE "public"."InboxDirection" AS ENUM ('INBOUND', 'OUTBOUND');
    END IF;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "public"."InboxThread" (
    "id" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "normalizedSubject" TEXT NOT NULL,
    "clientId" TEXT,
    "participantEmail" TEXT NOT NULL,
    "participantName" TEXT,
    "assignedToId" TEXT,
    "status" "public"."InboxThreadStatus" NOT NULL DEFAULT 'OPEN',
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "snippet" TEXT,
    "taskId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InboxThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "public"."InboxMessage" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "direction" "public"."InboxDirection" NOT NULL,
    "messageId" TEXT,
    "inReplyTo" TEXT,
    "imapUid" INTEGER,
    "fromEmail" TEXT NOT NULL,
    "fromName" TEXT,
    "toEmail" TEXT NOT NULL,
    "ccEmails" TEXT,
    "subject" TEXT NOT NULL,
    "textBody" TEXT,
    "htmlBody" TEXT,
    "attachments" JSONB,
    "sentByUserId" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InboxMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "InboxThread_status_lastMessageAt_idx" ON "public"."InboxThread"("status", "lastMessageAt");
CREATE INDEX IF NOT EXISTS "InboxThread_assignedToId_idx" ON "public"."InboxThread"("assignedToId");
CREATE INDEX IF NOT EXISTS "InboxThread_clientId_idx" ON "public"."InboxThread"("clientId");
CREATE INDEX IF NOT EXISTS "InboxThread_participantEmail_idx" ON "public"."InboxThread"("participantEmail");
CREATE UNIQUE INDEX IF NOT EXISTS "InboxMessage_messageId_key" ON "public"."InboxMessage"("messageId");
CREATE INDEX IF NOT EXISTS "InboxMessage_threadId_sentAt_idx" ON "public"."InboxMessage"("threadId", "sentAt");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'InboxThread_clientId_fkey'
    ) THEN
        ALTER TABLE "public"."InboxThread"
        ADD CONSTRAINT "InboxThread_clientId_fkey"
        FOREIGN KEY ("clientId") REFERENCES "public"."Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'InboxMessage_threadId_fkey'
    ) THEN
        ALTER TABLE "public"."InboxMessage"
        ADD CONSTRAINT "InboxMessage_threadId_fkey"
        FOREIGN KEY ("threadId") REFERENCES "public"."InboxThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
