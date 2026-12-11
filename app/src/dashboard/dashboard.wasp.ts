import { page, route, type Spec } from "@wasp.sh/spec";

import { DashboardPage } from "./DashboardPage" with { type: "ref" };

// The figures of the signed-in user's connections (getDashboardFacts, in connectors.wasp.ts).
export const dashboardSpec: Spec = [
  route("DashboardRoute", "/dashboard", page(DashboardPage, { authRequired: true })),
];
