import { page, route, type Spec } from "@wasp.sh/spec";

import { AdminUsersPage } from "./AdminUsersPage" with { type: "ref" };

export const adminSpec: Spec = [
  route("AdminRoute", "/admin", page(AdminUsersPage, { authRequired: true })),
];
