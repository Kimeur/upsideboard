import { job, query, type Spec } from "@wasp.sh/spec";

import { exploreKeyword, getKeywordTargets, getRankings, lookupKeyword, trackRankings } from "./operations" with { type: "ref" };

// Keywords: where the apps rank for their own name terms (a daily job per connection), and the live lookups of the
// Keywords and Explorer views, with Apple Ads popularity when the connection has an Apple Ads key.
export const keywordsSpec: Spec = [
  query(getRankings, { entities: ["StoreConnection", "RawReport"] }),
  query(getKeywordTargets, { entities: ["StoreConnection", "RawReport"] }),
  query(lookupKeyword, { entities: ["StoreConnection", "RawReport", "ConnectionFacts"] }),
  query(exploreKeyword, { entities: ["StoreConnection", "RawReport", "ConnectionFacts"] }),
  job(trackRankings, {
    executor: "PgBoss",
    entities: ["StoreConnection", "RawReport"],
    performExecutorOptions: { pgBoss: { expireInHours: 3, retryLimit: 0 } },
    // Every hour: a connection already measured today ends at once.
    schedule: { cron: "41 * * * *" },
  }),
];
