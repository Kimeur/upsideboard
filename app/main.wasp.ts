import { app } from "@wasp.sh/spec";

import { App } from "./src/client/App" with { type: "ref" };
import {
  clientEnvValidationSchema,
  serverEnvValidationSchema,
} from "./src/env" with { type: "ref" };
import { setupServer } from "./src/server/setup" with { type: "ref" };

import { adminSpec } from "./src/admin/admin.wasp";
import { authConfig, authSpec } from "./src/auth/auth.wasp";
import { head } from "./src/client/head.wasp";
import { emailSender } from "./src/server/emailSender.wasp";
import { cloudHead } from "./src/cloud/cloud.wasp";
import { connectorsSpec } from "./src/connectors/connectors.wasp";
import { dashboardSpec } from "./src/dashboard/dashboard.wasp";
import { keywordsSpec } from "./src/keywords/keywords.wasp";
import { storeSpec } from "./src/store/store.wasp";
import { liveSpec } from "./src/live/live.wasp";
import { mcpSpec } from "./src/mcp/mcp.wasp";
import { siteSpec } from "./src/site/site.wasp";
import { userSpec } from "./src/user/user.wasp";

export default app({
  name: "Upsideboard",
  wasp: { version: "^0.26.1" },
  title: "Upsideboard: all your apps, every upside found",
  head: [...(head ?? []), ...cloudHead],
  auth: authConfig,
  client: {
    rootComponent: App,
    envValidationSchema: clientEnvValidationSchema,
  },
  server: {
    envValidationSchema: serverEnvValidationSchema,
    setupFn: setupServer,
  },
  emailSender,
  spec: [siteSpec, authSpec, userSpec, adminSpec, connectorsSpec, dashboardSpec, liveSpec, keywordsSpec, storeSpec, mcpSpec],
});
