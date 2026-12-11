-- CreateTable
CREATE TABLE "LiveHook" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "lastEventAt" TIMESTAMP(3),

    CONSTRAINT "LiveHook_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LiveEvent" (
    "hookId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "periodType" TEXT,
    "productId" TEXT,
    "store" TEXT,
    "environment" TEXT,
    "country" TEXT,
    "currency" TEXT,
    "priceLocal" DOUBLE PRECISION,
    "priceUsd" DOUBLE PRECISION,
    "taxPct" DOUBLE PRECISION,
    "commissionPct" DOUBLE PRECISION,
    "isTrialConversion" BOOLEAN,
    "eventAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LiveEvent_pkey" PRIMARY KEY ("hookId","eventId")
);

-- CreateIndex
CREATE UNIQUE INDEX "LiveHook_userId_key" ON "LiveHook"("userId");

-- CreateIndex
CREATE INDEX "LiveEvent_hookId_eventAt_idx" ON "LiveEvent"("hookId", "eventAt");

-- AddForeignKey
ALTER TABLE "LiveHook" ADD CONSTRAINT "LiveHook_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LiveEvent" ADD CONSTRAINT "LiveEvent_hookId_fkey" FOREIGN KEY ("hookId") REFERENCES "LiveHook"("id") ON DELETE CASCADE ON UPDATE CASCADE;
