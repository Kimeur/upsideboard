import { action, api, query, type Spec } from "@wasp.sh/spec";

import { createLiveHook, deleteLiveHook, getLiveFeed, getLiveHook, revenueCatHook } from "./operations" with { type: "ref" };

// Real-time purchases from RevenueCat: a webhook per account, the events it stored, and the live view's feed.
export const liveSpec: Spec = [
  api("POST", "/hooks/revenuecat/:hookId", revenueCatHook, { auth: false, entities: ["LiveHook", "LiveEvent"] }),
  query(getLiveHook, { entities: ["LiveHook"] }),
  query(getLiveFeed, { entities: ["LiveHook", "LiveEvent", "RawReport"] }),
  action(createLiveHook, { entities: ["LiveHook"] }),
  action(deleteLiveHook, { entities: ["LiveHook"] }),
];
