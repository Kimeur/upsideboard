-- iTunes Search answers shared across accounts and processes, and the one shared pace for Apple's API.
-- CreateTable
CREATE TABLE "ItunesSearch" (
    "country" TEXT NOT NULL,
    "term" TEXT NOT NULL,
    "results" JSONB NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ItunesSearch_pkey" PRIMARY KEY ("country","term")
);

-- CreateIndex
CREATE INDEX "ItunesSearch_fetchedAt_idx" ON "ItunesSearch"("fetchedAt");

-- CreateTable
CREATE TABLE "ItunesGate" (
    "id" INTEGER NOT NULL,
    "lastCall" TIMESTAMP(3) NOT NULL,
    "blockedUntil" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ItunesGate_pkey" PRIMARY KEY ("id")
);

INSERT INTO "ItunesGate" ("id", "lastCall", "blockedUntil") VALUES (1, '1970-01-01', '1970-01-01');
