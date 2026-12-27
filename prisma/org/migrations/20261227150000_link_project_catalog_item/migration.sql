-- Link Project to default InvoiceCatalogItem
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "defaultCatalogItemId" TEXT;

CREATE INDEX IF NOT EXISTS "Project_defaultCatalogItemId_idx"
  ON "Project"("defaultCatalogItemId");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Project_defaultCatalogItemId_fkey'
  ) THEN
    ALTER TABLE "Project"
      ADD CONSTRAINT "Project_defaultCatalogItemId_fkey"
      FOREIGN KEY ("defaultCatalogItemId") REFERENCES "InvoiceCatalogItem"("id")
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
