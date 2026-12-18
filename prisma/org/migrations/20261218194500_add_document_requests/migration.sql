-- CreateEnum
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'DocumentRequestStatus') THEN
        CREATE TYPE "public"."DocumentRequestStatus" AS ENUM ('PENDING', 'UPLOADED', 'APPROVED', 'REJECTED');
    END IF;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "public"."DocumentRequest" (
    "id" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "taskId" TEXT,
    "occurrenceId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "public"."DocumentRequestStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT,
    "assignedToId" TEXT,
    "documentId" TEXT,
    "reviewNote" TEXT,
    "dueDate" TIMESTAMP(3),
    "uploadedAt" TIMESTAMP(3),
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DocumentRequest_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DocumentRequest_clientId_status_idx" ON "public"."DocumentRequest"("clientId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DocumentRequest_taskId_idx" ON "public"."DocumentRequest"("taskId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "DocumentRequest_occurrenceId_idx" ON "public"."DocumentRequest"("occurrenceId");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DocumentRequest_clientId_fkey') THEN
        ALTER TABLE "public"."DocumentRequest"
        ADD CONSTRAINT "DocumentRequest_clientId_fkey"
        FOREIGN KEY ("clientId") REFERENCES "public"."Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DocumentRequest_taskId_fkey') THEN
        ALTER TABLE "public"."DocumentRequest"
        ADD CONSTRAINT "DocumentRequest_taskId_fkey"
        FOREIGN KEY ("taskId") REFERENCES "public"."Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DocumentRequest_occurrenceId_fkey') THEN
        ALTER TABLE "public"."DocumentRequest"
        ADD CONSTRAINT "DocumentRequest_occurrenceId_fkey"
        FOREIGN KEY ("occurrenceId") REFERENCES "public"."TaskOccurrence"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'DocumentRequest_documentId_fkey') THEN
        ALTER TABLE "public"."DocumentRequest"
        ADD CONSTRAINT "DocumentRequest_documentId_fkey"
        FOREIGN KEY ("documentId") REFERENCES "public"."ClientDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
