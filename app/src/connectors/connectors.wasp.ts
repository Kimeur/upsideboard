import { action, job, page, query, route, type Spec } from "@wasp.sh/spec";

import { ConnectionsPage } from "./ConnectionsPage" with { type: "ref" };
import {
  addAscConnection,
  deleteConnection,
  getConnections,
  getDashboardAlerts,
  getDashboardFacts,
  getDownloads,
  syncConnection,
  testConnection,
} from "./operations" with { type: "ref" };
import { syncAppStoreSales } from "./syncJob" with { type: "ref" };

// Store connections: the keys people add (App Store Connect first; RevenueCat and
// Google Play next) and the background sync that turns them into figures.
export const connectorsSpec: Spec = [
  route("ConnectionsRoute", "/connections", page(ConnectionsPage, { authRequired: true })),
  query(getConnections, { entities: ["StoreConnection"] }),
  query(getDownloads, { entities: ["SalesDay"] }),
  query(getDashboardFacts, { entities: ["ConnectionFacts"] }),
  query(getDashboardAlerts, { entities: ["ConnectionFacts"] }),
  action(addAscConnection, { entities: ["StoreConnection"] }),
  action(testConnection, { entities: ["StoreConnection"] }),
  action(syncConnection, { entities: ["StoreConnection"] }),
  // SalesDay too, so the downloads on screen refresh once a key is removed.
  action(deleteConnection, { entities: ["StoreConnection", "SalesDay"] }),
  job(syncAppStoreSales, {
    executor: "PgBoss",
    entities: ["StoreConnection", "RawReport", "ConnectionFacts", "SalesDay"],
    // A first sync downloads six months of reports and every Analytics file: give it time (pg-boss 8 default: 15 min).
    performExecutorOptions: { pgBoss: { expireInHours: 3, retryLimit: 1, retryDelay: 600 } },
    // Every 4 hours: Apple publishes each daily report the next morning, Pacific time.
    schedule: { cron: "17 */4 * * *" },
  }),
];
