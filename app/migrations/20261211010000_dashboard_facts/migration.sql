-- DropForeignKey
ALTER TABLE "ReportDay" DROP CONSTRAINT "ReportDay_connectionId_fkey";

-- DropTable
DROP TABLE "ReportDay";

-- CreateTable
CREATE TABLE "RawReport" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RawReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectionFacts" (
    "connectionId" TEXT NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL,
    "data" JSONB NOT NULL,

    CONSTRAINT "ConnectionFacts_pkey" PRIMARY KEY ("connectionId")
);

-- CreateIndex
CREATE UNIQUE INDEX "RawReport_connectionId_kind_key_key" ON "RawReport"("connectionId", "kind", "key");

-- AddForeignKey
ALTER TABLE "RawReport" ADD CONSTRAINT "RawReport_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "StoreConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConnectionFacts" ADD CONSTRAINT "ConnectionFacts_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "StoreConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
