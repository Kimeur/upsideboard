import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { User } from "wasp/entities";
import { exploreKeyword, getConnections, getDashboardAlerts, getDashboardFacts, getKeywordTargets, getLiveFeed, getRankings, getStorePreview, lookupKeyword } from "wasp/client/operations";
import markup from "./dashboard.html?raw";
import { SettingsView, UsersView } from "./SettingsViews";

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

// Until the stylesheet is in and the first figures are drawn, one loading screen covers the page: without it the
// markup showed unstyled (giant icons) and then the dashboard's own skeleton, one after the other.
const LOADER_CSS = `
.ub-loader{position:fixed;inset:0;z-index:1000;display:grid;place-content:center;justify-items:center;gap:14px;background:oklch(96.4% 0.002 60);color:oklch(47% 0.013 45);font:500 14px/1.4 "General Sans",ui-sans-serif,system-ui,sans-serif}
.ub-loader i{width:22px;height:22px;border-radius:50%;border:2px solid currentColor;border-right-color:transparent;animation:ub-spin .8s linear infinite}
@keyframes ub-spin{to{transform:rotate(360deg)}}
:root[data-theme="dark"] .ub-loader{background:oklch(17% 0.006 50);color:oklch(70% 0.01 60)}
@media (prefers-reduced-motion:reduce){.ub-loader i{animation:none;border-right-color:currentColor;opacity:.5}}
`;
// Past this, the dashboard shows whatever it has (its own error panel retries on its own).
const LOADER_MAX_MS = 20_000;
// The markup the scripts booted into, so a later mount in the same page load can be told apart.
let bootedInto: HTMLElement | null = null;

export function DashboardPage({ user }: { user: User }) {
  const [ready, setReady] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // The Settings and Users sections of the markup, found once it is in the page: React draws into them.
  const [hosts, setHosts] = useState<{ settings: HTMLElement | null; users: HTMLElement | null }>({ settings: null, users: null });
  useEffect(() => {
    setHosts({ settings: document.getElementById("settings-root"), users: document.getElementById("users-root") });
    const link = document.getElementById("nav-users");
    if (link) link.hidden = !user.isAdmin;
  }, [user.isAdmin]);
  useEffect(() => {
    // StrictMode runs effects twice in development, on the same markup: the scripts must be added only once.
    if (window.__ub) {
      // A new mount without a page load (log in again after the session ran out, then the router comes back here):
      // the scripts drew into markup that is gone and never boot twice, so load the page afresh.
      if (bootedInto && root.current && bootedInto !== root.current) window.location.reload();
      return;
    }
    bootedInto = root.current;
    window.__ub = { base: BASE, off: OFF, facts: async () => { const r = await getDashboardFacts({}); return r && { ...r, facts: JSON.parse(r.factsJson) }; }, alerts: () => getDashboardAlerts({}), live: () => getLiveFeed(), ranks: () => getRankings(), targets: () => getKeywordTargets(), kw: (what: string, params: Record<string, string>) => lookupKeyword({ what, ...params }), explore: (params: Record<string, string>) => exploreKeyword(params), store: (params: Record<string, string>) => getStorePreview(params), connections: () => getConnections() };
    let css = 0;
    let drawn = false;
    const done = () => css === STYLES.length && drawn && setReady(true);
    for (const href of STYLES) {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = BASE + href;
      link.onload = link.onerror = () => { css++; done(); };
      document.head.append(link);
    }
    // app.js takes "booting" off <main> once it has drawn figures, the empty state or an error.
    const main = document.getElementById("main");
    const seen = new MutationObserver(() => {
      if (main && !main.classList.contains("booting")) { drawn = true; seen.disconnect(); done(); }
    });
    if (main) seen.observe(main, { attributes: true, attributeFilter: ["class"] });
    else drawn = true;
    setTimeout(() => { seen.disconnect(); setReady(true); }, LOADER_MAX_MS);
    for (const src of SCRIPTS) {
      const script = document.createElement("script");
      script.src = BASE + src;
      script.async = false; // run in this order, like the deferred scripts of the original page
      document.body.append(script);
    }
  }, []);

  return (
    <>
      {!ready && (
        <div className="ub-loader" role="status" aria-live="polite">
          <style>{LOADER_CSS}</style>
          <i aria-hidden="true" />
          Loading your figures…
        </div>
      )}
      <div ref={root} style={ready ? undefined : { visibility: "hidden" }} dangerouslySetInnerHTML={{ __html: markup }} />
      {hosts.settings && createPortal(<SettingsView user={user} />, hosts.settings)}
      {hosts.users && user.isAdmin && createPortal(<UsersView user={user} />, hosts.users)}
    </>
  );
}
