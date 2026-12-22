import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useQuery } from "wasp/client/operations";
import { createPortal } from "react-dom";
import type { User } from "wasp/entities";
import { getConnections, getDashboardAlerts, getDashboardFacts, getFxRates, getKeywordTargets, getLiveFeed, getRankings } from "wasp/client/operations";
import markup from "./dashboard.html?raw";
import { BASE, DashboardMount, MagicLoader, preloadDashboard } from "./DashboardMount";
import { SettingsView, UserMenu } from "./SettingsViews";
import { signedIn } from "./signedIn";
import { slowQuery } from "./slowQuery";

// Views whose data has no backend in this app yet: hidden, and their loaders ask nothing. (None left.)
const OFF: string[] = [];

export const DashboardPage = signedIn(Dashboard);

// The first figures are asked for as soon as the page knows who is signed in, alongside the connections, instead of
// after the dashboard's scripts have loaded: the database is a long round trip away, so these calls run side by side.
// The scripts take each answer once (first()); every later call asks the server again.
// Answers older than EARLY_MS are dropped (a redirect to Connections, then Back: the figures may have changed since).
type Early = { at: number; facts?: Promise<unknown>; alerts?: Promise<unknown>; live?: Promise<unknown> };
const EARLY_MS = 30_000;
let early: Early | null = null;
const factsNow = async () => { const r = await getDashboardFacts({}); return r && { ...r, facts: JSON.parse(r.factsJson) }; };
function startEarly() {
  if (early && Date.now() - early.at < EARLY_MS) return;
  const quiet = <T,>(p: Promise<T>) => { p.catch(() => {}); return p; }; // a failure surfaces when the scripts read it
  early = { at: Date.now(), facts: quiet(factsNow()), alerts: quiet(getDashboardAlerts({})), live: quiet(getLiveFeed()) };
}
const first = (key: "facts" | "alerts" | "live", ask: () => Promise<unknown>) => () => {
  const p = early && Date.now() - early.at < EARLY_MS ? early[key] : undefined;
  if (early) delete early[key];
  return p ?? ask();
};

// An account with no connection yet (a first sign-in) goes straight to Connections, under the same loading screen:
// the dashboard is not drawn first. Settings stays reachable without one.
function Dashboard({ user }: { user: User }) {
  // Once per mount (not on every render). Settings needs no figures: nothing to ask ahead there.
  useState(() => { if (!/^#(settings|users)/.test(window.location.hash)) startEarly(); return null; });
  preloadDashboard();
  const conns = useQuery(getConnections, undefined, { retry: false, refetchOnWindowFocus: false });
  const navigate = useNavigate();
  // A connections request that never answers must not hold the loader: after 10 s the dashboard mounts anyway.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), 10000);
    return () => clearTimeout(t);
  }, []);
  const none = conns.data?.connections?.length === 0 && !/^#(settings|users)/.test(window.location.hash);
  useEffect(() => {
    if (none) { early = null; navigate("/connections", { replace: true }); }
  }, [none, navigate]);
  if ((conns.isLoading && !waited) || none) return <MagicLoader text="Magic is on its way" />;
  return <Board user={user} />;
}

function Board({ user }: { user: User }) {
  // The Settings section and the account menu spot of the markup, found once it is in the page: React draws into them.
  const [hosts, setHosts] = useState<{ settings: HTMLElement | null; menu: HTMLElement | null }>({ settings: null, menu: null });
  useEffect(() => {
    setHosts({ settings: document.getElementById("settings-root"), menu: document.getElementById("side-user") });
    const link = document.getElementById("nav-users");
    if (link) link.hidden = !user.isAdmin;
  }, [user.isAdmin]);

  return (
    <>
      <DashboardMount
        markup={markup}
        loading="Magic is on its way"
        bridge={() => ({ base: BASE, off: OFF, facts: first("facts", factsNow), alerts: first("alerts", () => getDashboardAlerts({})), live: first("live", () => getLiveFeed()), ranks: () => getRankings(), targets: () => getKeywordTargets(), kw: (what: string, params: Record<string, string>) => slowQuery("lookup-keyword", { what, ...params }), explore: (params: Record<string, string>) => slowQuery("explore-keyword", params), store: (params: Record<string, string>) => slowQuery("get-store-preview", params), connections: () => getConnections(), fx: () => getFxRates() })}
      />
      {hosts.settings && createPortal(<SettingsView user={user} />, hosts.settings)}
      {hosts.menu && createPortal(<UserMenu user={user} />, hosts.menu)}
    </>
  );
}
