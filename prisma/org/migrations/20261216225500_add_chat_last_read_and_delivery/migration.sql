-- AlterTable
ALTER TABLE "public"."ConversationMember" ADD COLUMN IF NOT EXISTS "lastReadAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE IF NOT EXISTS "public"."MessageDelivery" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deliveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MessageDelivery_messageId_idx" ON "public"."MessageDelivery"("messageId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "MessageDelivery_messageId_userId_key" ON "public"."MessageDelivery"("messageId", "userId");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'MessageDelivery_messageId_fkey'
    ) THEN
        ALTER TABLE "public"."MessageDelivery"
        ADD CONSTRAINT "MessageDelivery_messageId_fkey"
        FOREIGN KEY ("messageId") REFERENCES "public"."Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;
