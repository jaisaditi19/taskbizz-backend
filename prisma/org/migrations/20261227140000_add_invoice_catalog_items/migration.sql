-- CreateTable
CREATE TABLE IF NOT EXISTS "InvoiceCatalogItem" (
    "id" TEXT NOT NULL,
    "itemCode" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "hsnSacCode" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'Service',
    "pricePaise" INTEGER NOT NULL DEFAULT 0,
    "taxRate" DOUBLE PRECISION NOT NULL DEFAULT 18,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InvoiceCatalogItem_pkey" PRIMARY KEY ("id")
);

-- AlterTable
ALTER TABLE "InvoiceItem" ADD COLUMN IF NOT EXISTS "catalogItemId" TEXT;
ALTER TABLE "InvoiceItem" ADD COLUMN IF NOT EXISTS "itemCode" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "InvoiceCatalogItem_itemCode_key" ON "InvoiceCatalogItem"("itemCode");
CREATE INDEX IF NOT EXISTS "InvoiceCatalogItem_isActive_idx" ON "InvoiceCatalogItem"("isActive");
CREATE INDEX IF NOT EXISTS "InvoiceCatalogItem_name_idx" ON "InvoiceCatalogItem"("name");
CREATE INDEX IF NOT EXISTS "InvoiceItem_catalogItemId_idx" ON "InvoiceItem"("catalogItemId");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'InvoiceItem_catalogItemId_fkey'
    ) THEN
        ALTER TABLE "InvoiceItem"
            ADD CONSTRAINT "InvoiceItem_catalogItemId_fkey"
            FOREIGN KEY ("catalogItemId") REFERENCES "InvoiceCatalogItem"("id")
            ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
