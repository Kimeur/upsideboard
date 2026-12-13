import { useEffect } from "react";
import { exploreKeyword, getConnections, getDashboardAlerts, getDashboardFacts, getKeywordTargets, getLiveFeed, getRankings, getStorePreview, lookupKeyword } from "wasp/client/operations";
import markup from "./dashboard.html?raw";

// The dashboard is the stats client ported as it is: plain scripts that draw into the markup above, served from
// public/dashboard-ui/ (absolute paths, nginx asks browsers to revalidate them on every load). They boot once per
// page load and never tear down, so every link into or out of this page is a full page load, not a router link.
const BASE = "/dashboard-ui/";
const STYLES = ["app.css"];
const SCRIPTS = ["vendor/d3.min.js", "vendor/topojson-client.min.js", "opportunities.js", "explore.js", "tour.js", "app.js"];
// Views whose data has no backend in this app yet: hidden, and their loaders ask nothing. (None left.)
const OFF: string[] = [];

declare global {
  interface Window {
    __ub?: { base: string; off: string[]; facts: () => Promise<unknown>; alerts: () => Promise<unknown>; live: () => Promise<unknown>; ranks: () => Promise<unknown>; targets: () => Promise<unknown>; kw: (what: string, params: Record<string, string>) => Promise<unknown>; explore: (params: Record<string, string>) => Promise<unknown>; store: (params: Record<string, string>) => Promise<unknown>; connections: () => Promise<unknown> };
  }
}

export function DashboardPage() {
  useEffect(() => {
    // StrictMode runs effects twice in development: the scripts must be added only once.
    if (window.__ub) return;
    window.__ub = { base: BASE, off: OFF, facts: async () => { const r = await getDashboardFacts({}); return r && { ...r, facts: JSON.parse(r.factsJson) }; }, alerts: () => getDashboardAlerts({}), live: () => getLiveFeed(), ranks: () => getRankings(), targets: () => getKeywordTargets(), kw: (what: string, params: Record<string, string>) => lookupKeyword({ what, ...params }), explore: (params: Record<string, string>) => exploreKeyword(params), store: (params: Record<string, string>) => getStorePreview(params), connections: () => getConnections() };
    for (const href of STYLES) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = BASE + href;
      document.head.append(link);
    }
    for (const src of SCRIPTS) {
      const script = document.createElement("script");
      script.src = BASE + src;
      script.async = false; // run in this order, like the deferred scripts of the original page
      document.body.append(script);
    }
  }, []);

  return <div dangerouslySetInnerHTML={{ __html: markup }} />;
}
