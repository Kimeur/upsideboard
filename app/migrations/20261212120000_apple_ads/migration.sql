-- Apple Ads on top of an App Store connection (keyword popularity).
ALTER TABLE "StoreConnection" ADD COLUMN "adsSecret" TEXT;
ALTER TABLE "StoreConnection" ADD COLUMN "adsPublicKey" TEXT;
ALTER TABLE "StoreConnection" ADD COLUMN "adsAccount" TEXT;
