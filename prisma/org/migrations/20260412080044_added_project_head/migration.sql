-- CreateTable
CREATE TABLE "public"."ProjectHead" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "ProjectHead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectHead_projectId_userId_key" ON "public"."ProjectHead"("projectId", "userId");

-- AddForeignKey
ALTER TABLE "public"."ProjectHead" ADD CONSTRAINT "ProjectHead_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "public"."Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
