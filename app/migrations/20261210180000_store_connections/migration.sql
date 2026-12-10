-- CreateTable
CREATE TABLE "StoreConnection" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "keyId" TEXT NOT NULL,
    "issuerId" TEXT NOT NULL,
    "vendorNumber" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'syncing',
    "lastError" TEXT,
    "lastSyncAt" TIMESTAMP(3),

    CONSTRAINT "StoreConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReportDay" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "found" BOOLEAN NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReportDay_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SalesDay" (
    "id" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "appleId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "units" INTEGER NOT NULL,

    CONSTRAINT "SalesDay_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StoreConnection_userId_provider_keyId_key" ON "StoreConnection"("userId", "provider", "keyId");

-- CreateIndex
CREATE UNIQUE INDEX "ReportDay_connectionId_date_key" ON "ReportDay"("connectionId", "date");

-- CreateIndex
CREATE INDEX "SalesDay_connectionId_date_idx" ON "SalesDay"("connectionId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "SalesDay_connectionId_date_appleId_key" ON "SalesDay"("connectionId", "date", "appleId");

-- AddForeignKey
ALTER TABLE "StoreConnection" ADD CONSTRAINT "StoreConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReportDay" ADD CONSTRAINT "ReportDay_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "StoreConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SalesDay" ADD CONSTRAINT "SalesDay_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "StoreConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;
