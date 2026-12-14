import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useQuery } from "wasp/client/operations";
import { createPortal } from "react-dom";
import type { User } from "wasp/entities";
import { exploreKeyword, getConnections, getDashboardAlerts, getDashboardFacts, getFxRates, getKeywordTargets, getLiveFeed, getRankings, getStorePreview, lookupKeyword } from "wasp/client/operations";
import markup from "./dashboard.html?raw";
import { BASE, DashboardMount, MagicLoader } from "./DashboardMount";
import { SettingsView, UserMenu } from "./SettingsViews";
import { signedIn } from "./signedIn";

// Views whose data has no backend in this app yet: hidden, and their loaders ask nothing. (None left.)
const OFF: string[] = [];

export const DashboardPage = signedIn(Dashboard);

// An account with no connection yet (a first sign-in) goes straight to Connections, under the same loading screen:
// the dashboard is not drawn first. Settings stays reachable without one.
function Dashboard({ user }: { user: User }) {
  const conns = useQuery(getConnections, undefined, { retry: false });
  const navigate = useNavigate();
  // A connections request that never answers must not hold the loader: after 10 s the dashboard mounts anyway.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWaited(true), 10000);
    return () => clearTimeout(t);
  }, []);
  const none = conns.data?.connections?.length === 0 && !/^#(settings|users)/.test(window.location.hash);
  useEffect(() => {
    if (none) navigate("/connections", { replace: true });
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
        bridge={() => ({ base: BASE, off: OFF, facts: async () => { const r = await getDashboardFacts({}); return r && { ...r, facts: JSON.parse(r.factsJson) }; }, alerts: () => getDashboardAlerts({}), live: () => getLiveFeed(), ranks: () => getRankings(), targets: () => getKeywordTargets(), kw: (what: string, params: Record<string, string>) => lookupKeyword({ what, ...params }), explore: (params: Record<string, string>) => exploreKeyword(params), store: (params: Record<string, string>) => getStorePreview(params), connections: () => getConnections(), fx: () => getFxRates() })}
      />
      {hosts.settings && createPortal(<SettingsView user={user} />, hosts.settings)}
      {hosts.menu && createPortal(<UserMenu user={user} />, hosts.menu)}
    </>
  );
}
