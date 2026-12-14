import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { User } from "wasp/entities";
import { exploreKeyword, getConnections, getDashboardAlerts, getDashboardFacts, getKeywordTargets, getLiveFeed, getRankings, getStorePreview, lookupKeyword } from "wasp/client/operations";
import markup from "./dashboard.html?raw";
import { BASE, DashboardMount } from "./DashboardMount";
import { SettingsView, UserMenu, UsersView } from "./SettingsViews";
import { signedIn } from "./signedIn";

// Views whose data has no backend in this app yet: hidden, and their loaders ask nothing. (None left.)
const OFF: string[] = [];

export const DashboardPage = signedIn(Dashboard);

function Dashboard({ user }: { user: User }) {
  // The Settings and Users sections of the markup, found once it is in the page: React draws into them.
  const [hosts, setHosts] = useState<{ settings: HTMLElement | null; users: HTMLElement | null; menu: HTMLElement | null }>({ settings: null, users: null, menu: null });
  useEffect(() => {
    setHosts({ settings: document.getElementById("settings-root"), users: document.getElementById("users-root"), menu: document.getElementById("side-user") });
    const link = document.getElementById("nav-users");
    if (link) link.hidden = !user.isAdmin;
  }, [user.isAdmin]);

  return (
    <>
      <DashboardMount
        markup={markup}
        loading="Magic is on its way"
        bridge={() => ({ base: BASE, off: OFF, facts: async () => { const r = await getDashboardFacts({}); return r && { ...r, facts: JSON.parse(r.factsJson) }; }, alerts: () => getDashboardAlerts({}), live: () => getLiveFeed(), ranks: () => getRankings(), targets: () => getKeywordTargets(), kw: (what: string, params: Record<string, string>) => lookupKeyword({ what, ...params }), explore: (params: Record<string, string>) => exploreKeyword(params), store: (params: Record<string, string>) => getStorePreview(params), connections: () => getConnections() })}
      />
      {hosts.settings && createPortal(<SettingsView user={user} />, hosts.settings)}
      {hosts.menu && createPortal(<UserMenu user={user} />, hosts.menu)}
      {hosts.users && user.isAdmin && createPortal(<UsersView user={user} />, hosts.users)}
    </>
  );
}
