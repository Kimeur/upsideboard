import { page, route, type Spec } from "@wasp.sh/spec";

import { homeSpec } from "../cloud/cloud.wasp";
import { DemoPage } from "./demo/DemoPage" with { type: "ref" };
import { NotFoundPage } from "./NotFound" with { type: "ref" };
import { FunnelPage } from "./tools/FunnelPage" with { type: "ref" };
import { KeywordFieldPage } from "./tools/KeywordFieldPage" with { type: "ref" };
import { NameCheckerPage } from "./tools/NameCheckerPage" with { type: "ref" };
import { ToolsPage } from "./tools/ToolsPage" with { type: "ref" };

// The home page (and, on upsideboard.com, the legal pages) come from src/cloud/.
// Every public page is prerendered to static HTML (SEO, AI crawlers, works without JS).
export const siteSpec: Spec = [
  homeSpec,
  route("DemoRoute", "/demo", page(DemoPage), { prerender: true }),
  route("ToolsRoute", "/tools", page(ToolsPage), { prerender: true }),
  route("NameCheckerRoute", "/tools/app-store-name-checker", page(NameCheckerPage), { prerender: true }),
  route("KeywordFieldRoute", "/tools/keyword-field-builder", page(KeywordFieldPage), { prerender: true }),
  route("FunnelRoute", "/tools/funnel-leak-finder", page(FunnelPage), { prerender: true }),
  // Prerendered so nginx can answer unknown paths with a real 404 status and this page.
  route("NotFound404Route", "/404", page(NotFoundPage), { prerender: true }),
  route("NotFoundRoute", "*", page(NotFoundPage)),
];
