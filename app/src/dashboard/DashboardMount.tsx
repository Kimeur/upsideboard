import { useEffect, useRef, useState } from "react";

// The dashboard is the stats client ported as it is: plain scripts that draw into the markup (dashboard.html), served
// from public/dashboard-ui/ (absolute paths, nginx asks browsers to revalidate them on every load). They boot once per
// page load and never tear down, so every link into or out of a page that mounts them is a full page load, not a
// router link. Mounted by /dashboard (DashboardPage.tsx, the signed-in figures) and /demo (src/site/demo, made-up ones).
export const BASE = "/dashboard-ui/";
const STYLES = ["app.css"];
const SCRIPTS = ["vendor/d3.min.js", "vendor/topojson-client.min.js", "explore.js", "tour.js", "app.js"];
// The Opportunities rules (globalThis.Opportunities, read by app.js) live in src/shared, where the MCP server reads them
// too. Imported on mount, before the scripts are added, so the pages that never show the dashboard do not carry them.
const loadOpportunities = () => import("../shared/opportunities.js");

// Fetch the stylesheet and scripts while the page still waits on the server (the session, the connections), so they
// are in the browser cache when DashboardMount adds them. Once per page load.
let preloaded = false;
export function preloadDashboard() {
  if (preloaded || typeof document === "undefined") return;
  preloaded = true;
  // app.css @imports tokens.css and base.css: fetched only once app.css is in, unless asked for here.
  for (const [href, as] of [...[...STYLES, "tokens.css", "base.css"].map((f) => [f, "style"]), ...SCRIPTS.map((f) => [f, "script"])]) {
    const link = document.createElement("link");
    link.rel = "preload";
    link.as = as;
    link.href = BASE + href;
    document.head.append(link);
  }
}

// What app.js reads its data through (window.__ub). `off`: views whose data has no backend (hidden, never asked).
// `storage`: where the scripts keep their small per-browser memory, when not in localStorage (the demo keeps its own).
export type Bridge = {
  base: string;
  off: string[];
  facts: () => Promise<unknown>;
  alerts: () => Promise<unknown>;
  live: () => Promise<unknown>;
  ranks: () => Promise<unknown>;
  targets: () => Promise<unknown>;
  kw: (what: string, params: Record<string, string>) => Promise<unknown>;
  explore: (params: Record<string, string>) => Promise<unknown>;
  store: (params: Record<string, string>) => Promise<unknown>;
  connections?: () => Promise<unknown>;
  // Euro exchange rates for the display currency (Settings, Appearance); euros only without it.
  fx?: () => Promise<{ rates: Record<string, number> } | null>;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
};

declare global {
  interface Window {
    __ub?: Bridge;
  }
}

// Until the stylesheet is in and the first figures are drawn, one loading screen covers the page: without it the
// markup showed unstyled (giant icons) and then the dashboard's own skeleton, one after the other.
const LOADER_CSS = `
.ub-loader{position:fixed;inset:0;z-index:1000;display:grid;place-content:center;justify-items:center;gap:22px;background:#FFFFFF;color:#101114;font:600 20px/1.3 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;letter-spacing:-.01em}
.ub-loader .ub-lg{display:flex;align-items:center;gap:12px;font:600 34px/1 "Space Grotesk",ui-sans-serif,system-ui,sans-serif;letter-spacing:-.04em}
.ub-loader .ub-lg b{font-weight:600;color:#E0552F}
.ub-loader svg{width:40px;height:40px;overflow:visible;stroke:none}
.ub-loader rect{fill:#101114;stroke:none;transform-box:fill-box;transform-origin:50% 100%;animation:ub-bar 1.4s cubic-bezier(.45,0,.2,1) infinite}
.ub-loader .b2{animation-delay:.14s}
.ub-loader .b3{fill:#F0735A;animation-delay:.28s}
@keyframes ub-bar{0%,100%{transform:scaleY(1)}45%{transform:scaleY(.28)}}
.ub-loader p{margin:0;font-size:16px;font-weight:500;color:#5B5F66}
.ub-loader p span{display:inline-block;width:1.2em;text-align:left}
.ub-loader p span::after{content:"";animation:ub-dots 1.4s steps(4,end) infinite}
@keyframes ub-dots{0%{content:""}25%{content:"."}50%{content:".."}75%,100%{content:"..."}}
:root[data-theme="dark"] .ub-loader{background:#0E0F12;color:#F3F4F6}
:root[data-theme="dark"] .ub-loader rect:not(.b3){fill:#F3F4F6}
:root[data-theme="dark"] .ub-loader p{color:#A1A5AD}
:root[data-theme="dark"] .ub-loader .ub-lg b{color:#F07A55}
@media (prefers-reduced-motion:reduce){.ub-loader rect,.ub-loader p span::after{animation:none}.ub-loader p span::after{content:"..."}}
`;
// Past this, the dashboard shows whatever it has (its own error panel retries on its own).
const LOADER_MAX_MS = 20_000;
// The markup the scripts booted into, so a later mount in the same page load can be told apart.
let bootedInto: HTMLElement | null = null;

// `bridge` is called once, in the browser, before the scripts load. `loading`: the loading screen's text.
export function DashboardMount({ markup, bridge, loading }: { markup: string; bridge: () => Bridge; loading: string }) {
  const [ready, setReady] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // StrictMode runs effects twice in development, on the same markup: the scripts must be added only once.
    if (window.__ub) {
      // A new mount without a page load (log in again after the session ran out, then the router comes back here):
      // the scripts drew into markup that is gone and never boot twice, so load the page afresh.
      if (bootedInto && root.current && bootedInto !== root.current) window.location.reload();
      return;
    }
    bootedInto = root.current;
    window.__ub = bridge();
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
    const addScripts = () => {
      for (const src of SCRIPTS) {
        const script = document.createElement("script");
        script.src = BASE + src;
        script.async = false; // run in this order, like the deferred scripts of the original page
        document.body.append(script);
      }
    };
    loadOpportunities().then(addScripts, addScripts);
  }, []);

  // Leaving through the router (browser back or forward, a navigate() call) keeps this page load, and with it the
  // dashboard's stylesheet and scripts, which would restyle the page shown next (its body font and background). Reload
  // that page instead, like a link out. A cleanup on the same path (StrictMode's second run in development) is no exit.
  useEffect(() => {
    const at = window.location.pathname;
    return () => { setTimeout(() => { if (window.location.pathname !== at) window.location.reload(); }); };
  }, []);

  return (
    <>
      {!ready && <MagicLoader text={loading} />}
      <div ref={root} style={ready ? undefined : { visibility: "hidden" }} dangerouslySetInnerHTML={{ __html: markup }} />
    </>
  );
}

// The full-page loading screen. Also shown by signedIn() while the session is checked, so the wait reads as one.
export function MagicLoader({ text }: { text: string }) {
  return (
        <div className="ub-loader" role="status" aria-live="polite">
          {/* CSS as innerHTML: the prerender minifies style text, which React would report as a hydration mismatch (#418). */}
          <style dangerouslySetInnerHTML={{ __html: LOADER_CSS }} />
          {/* The logo: its three bars falling and rising one after the other, then the name. */}
          <div className="ub-lg" aria-hidden="true">
            <svg viewBox="0 0 28 28">
              <rect className="b1" x="3" y="13" width="6" height="11" rx="2" />
              <rect className="b2" x="11" y="9" width="6" height="15" rx="2" />
              <rect className="b3" x="19" y="3" width="6" height="21" rx="2" />
            </svg>
            <span><b>upside</b>board</span>
          </div>
          <p>{text.replace(/[.…]+$/, "")}<span aria-hidden="true" /></p>
        </div>
  );
}
