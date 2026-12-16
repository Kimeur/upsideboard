-- AdMob ad revenue on top of an App Store connection: the Google refresh token (encrypted) and the publisher account.
ALTER TABLE "StoreConnection" ADD COLUMN "admobSecret" TEXT;
ALTER TABLE "StoreConnection" ADD COLUMN "admobAccount" TEXT;
