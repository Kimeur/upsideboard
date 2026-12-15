import { action, job, page, query, route, type Spec } from "@wasp.sh/spec";

import { ConnectionsPage } from "./ConnectionsPage" with { type: "ref" };
import {
  addAscConnection,
  deleteConnection,
  finishAdmob,
  getConnections,
  getDashboardAlerts,
  getDashboardFacts,
  getDownloads,
  getFxRates,
  removeAdmobAccess,
  removeAdsAccess,
  removePlayAccess,
  setAdsAccess,
  setPlayAccess,
  startAdmob,
  startAdsKey,
  syncConnection,
  testConnection,
} from "./operations" with { type: "ref" };
import { syncAppStoreSales } from "./syncJob" with { type: "ref" };

// Store connections: the keys people add (App Store Connect, with Google Play on top of it; RevenueCat
// next) and the background sync that turns them into figures.
export const connectorsSpec: Spec = [
  route("ConnectionsRoute", "/connections", page(ConnectionsPage)),
  query(getConnections, { entities: ["StoreConnection", "ConnectionFacts"] }),
  query(getDownloads, { entities: ["SalesDay"] }),
  query(getDashboardFacts, { entities: ["ConnectionFacts"] }),
  query(getDashboardAlerts, { entities: ["ConnectionFacts"] }),
  query(getFxRates, { entities: ["RawReport"] }),
  action(addAscConnection, { entities: ["StoreConnection"] }),
  action(testConnection, { entities: ["StoreConnection"] }),
  action(syncConnection, { entities: ["StoreConnection"] }),
  action(setPlayAccess, { entities: ["StoreConnection"] }),
  // RawReport too: the Play files and kept reviews are deleted with the account.
  action(removePlayAccess, { entities: ["StoreConnection", "RawReport"] }),
  action(startAdsKey, { entities: ["StoreConnection", "RawReport"] }),
  action(setAdsAccess, { entities: ["StoreConnection", "RawReport"] }),
  action(removeAdsAccess, { entities: ["StoreConnection", "RawReport"] }),
  // AdMob (OAuth): start returns Google's consent address, finish takes the code back for the same user.
  action(startAdmob, { entities: ["StoreConnection"] }),
  action(finishAdmob, { entities: ["StoreConnection", "RawReport"] }),
  action(removeAdmobAccess, { entities: ["StoreConnection", "RawReport"] }),
  // SalesDay too, so the downloads on screen refresh once a key is removed.
  action(deleteConnection, { entities: ["StoreConnection", "SalesDay"] }),
  job(syncAppStoreSales, {
    executor: "PgBoss",
    entities: ["StoreConnection", "RawReport", "ConnectionFacts", "SalesDay", "User"],
    // A first sync downloads six months of reports and every Analytics file: give it time (pg-boss 8 default: 15 min).
    performExecutorOptions: { pgBoss: { expireInHours: 3, retryLimit: 1, retryDelay: 600 } },
    // Every hour: a full sync every 4 hours, and in between a quick check for a day Apple has just published
    // (Apple publishes each daily report the next morning, Pacific time, at no fixed hour).
    schedule: { cron: "17 * * * *" },
  }),
];
