import { query, type Spec } from "@wasp.sh/spec";

import { getStorePreview } from "./operations" with { type: "ref" };

// App page: how each app looks on the App Store, language by language (live listing and the version being prepared).
export const storeSpec: Spec = [query(getStorePreview, { entities: ["StoreConnection", "ConnectionFacts"] })];
