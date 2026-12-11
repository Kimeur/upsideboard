-- AlterTable
ALTER TABLE "ConnectionFacts" ADD COLUMN     "alertState" JSONB,
ADD COLUMN     "alerts" JSONB,
ADD COLUMN     "weekly" JSONB;
