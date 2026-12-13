import { useEffect, useRef, useState } from "react";

// The dashboard is the stats client ported as it is: plain scripts that draw into the markup (dashboard.html), served
// from public/dashboard-ui/ (absolute paths, nginx asks browsers to revalidate them on every load). They boot once per
// page load and never tear down, so every link into or out of a page that mounts them is a full page load, not a
// router link. Mounted by /dashboard (DashboardPage.tsx, the signed-in figures) and /demo (src/site/demo, made-up ones).
export const BASE = "/dashboard-ui/";
const STYLES = ["app.css"];
const SCRIPTS = ["vendor/d3.min.js", "vendor/topojson-client.min.js", "opportunities.js", "explore.js", "tour.js", "app.js"];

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
          {/* CSS as innerHTML: the prerender minifies style text, which React would report as a hydration mismatch (#418). */}
          <style dangerouslySetInnerHTML={{ __html: LOADER_CSS }} />
          <i aria-hidden="true" />
          {loading}
        </div>
      )}
      <div ref={root} style={ready ? undefined : { visibility: "hidden" }} dangerouslySetInnerHTML={{ __html: markup }} />
    </>
  );
}
