import { useEffect, useRef, useState, type ReactNode } from "react";
import { logout } from "wasp/client/auth";
import {
  createMcpKey,
  deleteMcpKey,
  getMcpKey,
  getConnections,
  getFxRates,
  getLiveHook,
  getPaginatedUsers,
  setAlertEmails,
  updateIsUserAdminById,
  useQuery,
} from "wasp/client/operations";
import type { User } from "wasp/entities";
import { useDebounce } from "../client/hooks/useDebounce";
import { SITE_URL } from "../site/config";
import { SELF_HOSTED } from "../site/edition";
import { SourceIcon, type SourceId } from "../connectors/SourceIcon";

// The dashboard's Settings and Users views. DashboardPage renders them into their <section>s of the dashboard markup
// (a React portal), so they sit under the same sidebar and use the dashboard's own styles (public/dashboard-ui/app.css).

const day = (d: Date | string) => new Date(d).toLocaleDateString("en", { day: "numeric", month: "long", year: "numeric" });
const when = (d: Date | string) =>
  new Date(d).toLocaleString("en", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

function Copy({ text, label }: { text: string; label: string }) {
  const [ok, setOk] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setOk(true);
    setTimeout(() => setOk(false), 2000);
  };
  return <button type="button" className="btn" onClick={copy}>{ok ? "Copied" : label}</button>;
}

const nameOf = (user: User) => user.username || (user.email ? user.email.split("@")[0] : "Your account");
const PLAN = SELF_HOSTED ? "Self-hosted" : "Early access";

function Avatar({ user, big }: { user: User; big?: boolean }) {
  return <span className={big ? "um-av big" : "um-av"} aria-hidden="true">{nameOf(user).slice(0, 1).toUpperCase()}</span>;
}

// One card of the Settings page: a title and a line on what it is for, then the settings.
function Section({ id, title, hint, children, danger }: { id: string; title: string; hint?: ReactNode; children: ReactNode; danger?: boolean }) {
  return (
    <section className={danger ? "sx-card danger" : "sx-card"} id={id} aria-labelledby={`${id}-h`}>
      <header className="sx-card-h">
        <h2 id={`${id}-h`}>{title}</h2>
        {hint && <p className="hint">{hint}</p>}
      </header>
      <div className="sx-body">{children}</div>
    </section>
  );
}

// The Settings tabs. The account menu's Notifications item opens its tab through this event.
const TABS = [
  { id: "profile", label: "Profile", d: "M10 10a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4ZM3.8 16.8c.6-3 3.1-4.8 6.2-4.8s5.6 1.8 6.2 4.8" },
  { id: "notifications", label: "Notifications", d: "M5 14V9a5 5 0 0 1 10 0v5l1.5 1.5h-13zM8.5 17.5h3" },
  { id: "appearance", label: "Appearance", d: "M10 17a7 7 0 1 1 0-14c3.9 0 7 2.7 7 6 0 2-1.6 3.3-3.5 3.3H12a1.5 1.5 0 0 0-1 2.6c.4.4.4 1.1-.1 1.6-.3.3-.6.5-.9.5ZM6.5 9.5h.01M9 6.5h.01M12.5 6.8h.01" },
  { id: "connections", label: "Connections", d: "M8.2 11.8 11.8 8.2M7 9.4 5.3 11.1a2.6 2.6 0 0 0 3.6 3.6l1.7-1.7M13 10.6l1.7-1.7a2.6 2.6 0 0 0-3.6-3.6L9.4 7" },
  { id: "data", label: "Data freshness", d: "M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM10 6.5V10l2.5 1.5" },
  { id: "users", label: "Users", d: "M7.5 9.5a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6ZM2.5 16.5c.4-2.6 2.4-4.2 5-4.2s4.6 1.6 5 4.2M13 4.2a2.8 2.8 0 0 1 0 5.2M14.6 12.6c1.6.5 2.6 1.8 2.9 3.9" },
  { id: "ai", label: "AI assistants", d: "M10 2.8l1.6 4 4 1.6-4 1.6-1.6 4-1.6-4-4-1.6 4-1.6zM15.5 13.5l.7 1.6 1.6.7-1.6.7-.7 1.6-.7-1.6-1.6-.7 1.6-.7z" },
  { id: "danger", label: "Delete account", d: "M4.5 6h11M8 6V4.5h4V6M6 6l.7 10h6.6L14 6" },
] as const;
type Tab = (typeof TABS)[number]["id"];
const TAB_EVENT = "ub:settings-tab";
// Old #users links open the Users tab.
let lastTab: Tab = typeof window !== "undefined" && window.location.hash.startsWith("#users") ? "users" : "profile";
export const openSettingsTab = (tab: Tab) => { lastTab = tab; window.dispatchEvent(new CustomEvent(TAB_EVENT, { detail: tab })); };
// The dashboard script (app.js) opens a tab with the same event before showing Settings: remember it for the first draw.
if (typeof window !== "undefined") window.addEventListener(TAB_EVENT, (e) => { const t = (e as CustomEvent<Tab>).detail; if (TABS.some((x) => x.id === t)) lastTab = t; });

// The account menu at the foot of the sidebar: avatar and name, opening upward on Settings, Connections, the plan and
// Log out. Settings and Users are views of the dashboard (hash links); Connections is its own page.
export function UserMenu({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    box.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  // The phone menu folds away once a view is picked.
  const go = () => { setOpen(false); document.body.classList.remove("nav-open"); };
  const tour = () => { go(); (window as unknown as { ubTour?: { start: () => void } }).ubTour?.start(); };
  return (
    <div className="um" ref={box}>
      {open && (
        <div className="um-pop" id="um-pop" role="menu" aria-label="Account">
          <div className="um-head">
            <Avatar user={user} big />
            <span className="um-id"><strong>{nameOf(user)}</strong>{user.email && <span>{user.email}</span>}</span>
          </div>
          <div className="um-group">
            <a role="menuitem" href="#settings" onClick={() => { go(); openSettingsTab("profile"); }}><Icon d="M10 12.6a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2ZM16.2 11.3l1.3 1-1.6 2.8-1.6-.6a6 6 0 0 1-1.6.9l-.2 1.7H9.3l-.3-1.7a6 6 0 0 1-1.6-.9l-1.6.6-1.6-2.8 1.3-1a6 6 0 0 1 0-1.8l-1.3-1L5.8 5.7l1.6.6a6 6 0 0 1 1.6-.9l.3-1.7h3.2l.3 1.7a6 6 0 0 1 1.6.9l1.6-.6 1.6 2.8-1.3 1a6 6 0 0 1 0 1.8Z" />Settings</a>
            <a role="menuitem" href="/connections"><Icon d="M8.2 11.8 11.8 8.2M7 9.4 5.3 11.1a2.6 2.6 0 0 0 3.6 3.6l1.7-1.7M13 10.6l1.7-1.7a2.6 2.6 0 0 0-3.6-3.6L9.4 7" />Connections</a>
            <a role="menuitem" href="#settings" onClick={() => { go(); openSettingsTab("notifications"); }}><Icon d="M5 14V9a5 5 0 0 1 10 0v5l1.5 1.5h-13zM8.5 17.5h3" />Notifications</a>
            {user.isAdmin && <a role="menuitem" href="#settings" onClick={() => { go(); openSettingsTab("users"); }}><Icon d="M7.5 9.5a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6ZM2.5 16.5c.4-2.6 2.4-4.2 5-4.2s4.6 1.6 5 4.2M13 4.2a2.8 2.8 0 0 1 0 5.2M14.6 12.6c1.6.5 2.6 1.8 2.9 3.9" />Users</a>}
            <button role="menuitem" type="button" onClick={tour}><Icon d="M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM8 7.8a2.1 2.1 0 1 1 2.6 2c-.4.2-.6.6-.6 1V11.5M10 14h.01" />Take the tour</button>
          </div>
          <div className="um-group um-plan"><span className="um-k">Plan</span><span>{PLAN}</span></div>
          <div className="um-group">
            <button role="menuitem" type="button" onClick={() => logout()}><Icon d="M8 4H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3M12 13.5 15.5 10 12 6.5M15.5 10H8" />Log out</button>
          </div>
        </div>
      )}
      <button type="button" className="um-btn" ref={btn} aria-haspopup="menu" aria-expanded={open} aria-controls="um-pop" onClick={() => setOpen(!open)}>
        <Avatar user={user} />
        <span className="um-id"><strong>{nameOf(user)}</strong><span>{PLAN}</span></span>
        <svg className="um-chev" viewBox="0 0 20 20" aria-hidden="true"><path d="m6 12 4-4 4 4" /></svg>
      </button>
    </div>
  );
}

function Icon({ d }: { d: string }) {
  return <svg className="um-ic" viewBox="0 0 20 20" aria-hidden="true"><path d={d} /></svg>;
}

// How fresh the figures are. app.js writes those lines into #status (dashboard.html); this section takes that node in.
function Freshness() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const status = document.getElementById("status");
    if (status && host.current) host.current.append(status);
  }, []);
  return <div ref={host} />;
}

export function SettingsView({ user }: { user: User }) {
  const [picked, setTab] = useState<Tab>(lastTab);
  const tab: Tab = picked === "users" && !user.isAdmin ? "profile" : picked;
  // Tabs opened at least once stay mounted (hidden): a new AI key is shown once and must survive a tab switch.
  const [opened, setOpened] = useState<Set<Tab>>(() => new Set([tab]));
  if (!opened.has(tab)) setOpened(new Set([...opened, tab]));
  useEffect(() => {
    const on = (e: Event) => setTab((e as CustomEvent<Tab>).detail);
    window.addEventListener(TAB_EVENT, on);
    return () => window.removeEventListener(TAB_EVENT, on);
  }, []);
  const pick = (t: Tab) => { lastTab = t; setTab(t); };
  return (
    <div className="sx">
      <header className="sx-top">
        <h2 className="sx-title">Settings</h2>
        <p className="hint">Your account, alerts, store keys and AI access, in one place.</p>
      </header>
      <div className="sx-grid">
        <nav className="sx-nav" aria-label="Settings">
          {TABS.filter((t) => t.id !== "users" || user.isAdmin).map((t) => (
            <button key={t.id} type="button" className={t.id === "danger" ? "sx-tab danger" : "sx-tab"} aria-current={tab === t.id ? "page" : undefined} onClick={() => pick(t.id)}>
              <Icon d={t.d} />{t.label}
            </button>
          ))}
        </nav>
        {/* The tabs that ask the server (Appearance, Connections, AI assistants, Users) are drawn from their first opening
            on: this view sits in every dashboard page load, and their requests used to run on the Overview too. */}
        <div className="sx-main">
          <div hidden={tab !== "profile"}>
            <Section id="st-acct" title="Profile" hint="Your log-in and plan.">
              <div className="sx-id">
                <Avatar user={user} big />
                <div className="sx-id-t">
                  <strong>{nameOf(user)}</strong>
                  {user.email && <span>{user.email}</span>}
                </div>
                <span className="st-chip">{PLAN}</span>
              </div>
              <div className="sx-fields">
                {user.email && <Field label="Email" value={user.email} />}
                <Field label="Member since" value={day(user.createdAt)} />
                <Field label="Plan" value={SELF_HOSTED ? "Self-hosted install" : "Early access, nothing billed before Upsideboard opens"} wide />
              </div>
              <div className="sx-foot"><button type="button" className="btn" onClick={() => logout()}>Log out</button></div>
            </Section>
          </div>
          <div hidden={tab !== "notifications"}>
            {user.email ? <AlertEmails initial={user.alertEmails} /> : (
              <Section id="st-notif" title="Notifications"><p className="st-line">Email alerts need an account with an email address.</p></Section>
            )}
          </div>
          {opened.has("appearance") && <div hidden={tab !== "appearance"}><Appearance /></div>}
          {opened.has("connections") && <div hidden={tab !== "connections"}><Connections /></div>}
          <div hidden={tab !== "data"}>
            <Section id="st-data" title="Data freshness" hint="Up to which day each source has reported, and when Upsideboard last checked.">
              <Freshness />
            </Section>
          </div>
          {user.isAdmin && tab === "users" && <UsersView user={user} />}
          {opened.has("ai") && <div hidden={tab !== "ai"}><McpKey /></div>}
          <div hidden={tab !== "danger"}>
            <Section id="st-del" title="Delete the account" hint="Your account, your store keys and every figure collected for you." danger>
              <p className="st-line">
                {SELF_HOSTED ? (
                  "Ask this install's admin to delete it."
                ) : (
                  <>Write to <a href="mailto:hello@upsideboard.com">hello@upsideboard.com</a> from the address you log in with, and it is deleted within a few days.</>
                )}
              </p>
            </Section>
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? "sx-field sx-wide" : "sx-field"}>
      <span className="sx-label">{label}</span>
      <span className="sx-value">{value}</span>
    </div>
  );
}

// The sources, as on the Connections page (same "connected" rule), read-only here: each with its state.
const STATE: Record<string, [string, string]> = {
  ok: ["Synced", "ok"],
  syncing: ["Syncing", "wait"],
  error: ["Retrying", "warn"],
  broken: ["Key refused", "bad"],
};
function Connections() {
  const { data, isLoading, isError } = useQuery(getConnections);
  const hook = useQuery(getLiveHook, undefined, { retry: false });
  const list = data?.connections ?? [];
  const asc = list[0];
  const synced = list.find((c) => c.lastSyncAt)?.lastSyncAt;
  const rows: { id: SourceId; name: string; on: boolean; pill: [string, string]; line: string }[] = [
    {
      id: "asc",
      name: "App Store Connect",
      on: list.some((c) => c.status === "ok" || !!c.lastSyncAt),
      pill: asc ? STATE[asc.status] ?? [asc.status, "wait"] : ["Not connected", "off"],
      line: asc ? `${list.length > 1 ? `${list.length} keys` : asc.label || "1 key"}${synced ? `, last synced ${when(synced)}` : ""}` : "Downloads, revenue and page views.",
    },
    {
      id: "rc",
      name: "RevenueCat",
      on: !!hook.data?.lastEventAt,
      pill: hook.data?.lastEventAt ? ["Receiving", "ok"] : hook.data ? ["Waiting for events", "wait"] : hook.isError ? ["Unknown", "off"] : ["Not connected", "off"],
      line: hook.data?.lastEventAt ? `Last purchase event ${when(hook.data.lastEventAt)}` : "Live purchases and trials, by webhook.",
    },
    {
      id: "ads",
      name: "Apple Ads",
      on: list.some((c) => !!c.adsAccount),
      pill: list.some((c) => !!c.adsAccount) ? ["Connected", "ok"] : ["Not connected", "off"],
      line: "Search popularity for your keywords.",
    },
    {
      id: "play",
      name: "Google Play",
      on: list.some((c) => !!c.playBucket),
      pill: list.some((c) => !!c.playBucket) ? ["Connected", "ok"] : ["Not connected", "off"],
      line: "Android downloads, revenue and countries.",
    },
  ];
  // AdMob only where the install has its Google client, as on the Connections page.
  const admob = list.find((c) => !!c.admobAccount);
  if (data?.admobReady)
    rows.push({
      id: "admob",
      name: "AdMob",
      on: !!admob,
      pill: admob ? ["Connected", "ok"] : ["Not connected", "off"],
      line: admob ? `Ad revenue from ${admob.admobAccount}` : "Ad revenue, by app and country.",
    });
  const count = rows.filter((r) => r.on).length;
  return (
    <Section id="st-conn" title="Connections" hint={isLoading ? "Loading…" : `${count} of ${rows.length} sources connected.`}>
      {isError ? (
        <p className="st-line">Could not load your connections. Open the Connections page to see them.</p>
      ) : (
        <ul className="sx-list">
          {rows.map((r) => (
            <li key={r.id}>
              <SourceIcon id={r.id} size={34} />
              <span className="sx-li-t"><strong>{r.name}</strong><span>{r.line}</span></span>
              {!isLoading && !(r.id === "rc" && hook.isLoading) && <span className={`sx-pill ${r.pill[1]}`}>{r.pill[0]}</span>}
            </li>
          ))}
        </ul>
      )}
      <div className="sx-foot"><a className="btn" href="/connections">{count ? "Manage connections" : "Connect a store"}</a></div>
    </Section>
  );
}

// Alerts and the weekly summary by email: the account's own switch.
function AlertEmails({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = async (next: boolean) => {
    setBusy(true);
    setError("");
    try {
      setOn((await setAlertEmails({ on: next })).alertEmails);
    } catch {
      setError("That did not save. Try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section id="st-notif" title="Notifications" hint="By email, to the address you log in with.">
      <label className="st-switch">
        <span className="sx-row-t"><strong>Email alerts</strong><span>Alerts after each sync, and a summary of each week.</span></span>
        <input type="checkbox" role="switch" checked={on} disabled={busy} onChange={(e) => change(e.target.checked)} />
      </label>
      {error && <p role="alert" className="hint st-err">{error}</p>}
    </Section>
  );
}

// The account's MCP key, for AI assistants (Claude Code, Cursor, ...). The server keeps only its hash,
// so the key itself is shown once, right after it is made.
function McpKey() {
  const { data: info, isLoading } = useQuery(getMcpKey);
  const [fresh, setFresh] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const endpoint = `${(SITE_URL || "https://upsideboard.com").replace(/\/$/, "")}/api/mcp`;
  const command = `claude mcp add --transport http upsideboard ${endpoint} --header "Authorization: Bearer ${fresh || "<key>"}"`;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn(); // Wasp refetches getMcpKey after each McpKey action.
    } catch {
      setError("That did not work. Try again.");
    } finally {
      setBusy(false);
    }
  };
  const make = () => {
    if (info && !window.confirm("Make a new key? The current key stops working at once.")) return;
    run(async () => setFresh((await createMcpKey()).key));
  };
  const remove = () => {
    if (!window.confirm("Delete the key? Assistants using it lose access at once.")) return;
    run(async () => {
      await deleteMcpKey();
      setFresh("");
    });
  };

  return (
    <Section id="st-mcp" title="MCP key" hint="Lets an AI assistant (Claude Code, Claude Desktop, Cursor, ...) read your apps' figures. Read-only.">
      <p className="st-line">Address <code className="st-code">{endpoint}</code></p>
      {fresh && (
        <div role="status" className="st-fresh">
          <p><strong>Your new key, shown once.</strong> Anyone with it can read your figures: keep it out of code and shared files.</p>
          <p><code className="st-code">{fresh}</code></p>
          <Copy text={fresh} label="Copy key" />
        </div>
      )}
      {isLoading ? null : info ? (
        <p className="st-line">
          Key <code className="st-code">{info.prefix}...</code>, made {when(info.createdAt)}, {info.lastUsedAt ? `last used ${when(info.lastUsedAt)}` : "not used yet"}.
        </p>
      ) : (
        !fresh && <p className="st-line">No key yet.</p>
      )}
      <div className="st-acts">
        <button type="button" className="btn" disabled={busy || isLoading} onClick={make}>{info ? "Make a new key" : "Make a key"}</button>
        {info && <button type="button" className="btn" disabled={busy} onClick={remove}>Delete</button>}
      </div>
      {error && <p role="alert" className="hint st-err">{error}</p>}
      <p className="st-line">Claude Code</p>
      <p><code className="st-code">{command}</code></p>
      <div className="st-acts"><Copy text={command} label="Copy command" /></div>
      <p className="hint">
        Other assistants and the full list of tools: <a href="https://github.com/Kimeur/upsideboard/blob/main/MCP.md">MCP.md</a>.
      </p>
    </Section>
  );
}

// Accounts, for admins only (the sidebar link is shown to admins; the server checks too).
export function UsersView({ user }: { user: User }) {
  const [page, setPage] = useState(0);
  const [q, setQ] = useState("");
  const query = useDebounce(q, 300);
  const [saveError, setSaveError] = useState("");
  const toggle = async (id: User["id"], isAdmin: boolean) => {
    setSaveError("");
    try {
      await updateIsUserAdminById({ id, isAdmin });
    } catch {
      setSaveError("That change did not save. Try again.");
    }
  };
  const { data, isLoading, error } = useQuery(
    getPaginatedUsers,
    { skipPages: page, emailContains: query || undefined },
    { enabled: user.isAdmin },
  );
  if (!user.isAdmin) {
    return (
      <Section id="st-users" title="Users"><p className="st-line">This view is for admins.</p></Section>
    );
  }
  return (
    <Section id="st-users" title="Users" hint="Accounts created with Upsideboard log-in. Waitlist entries are in Supabase, Table editor, waitlist.">
      <input
        type="search"
        className="tbl-search st-search"
        placeholder="Search by email"
        aria-label="Search by email"
        value={q}
        onChange={(e) => { setQ(e.target.value); setPage(0); }}
        maxLength={200}
        autoComplete="off"
        spellCheck={false}
      />
      {isLoading && <p className="hint">Loading…</p>}
      {error && <p className="hint st-err" role="alert">Could not load accounts.</p>}
      {saveError && <p className="hint st-err" role="alert">{saveError}</p>}
      {data && (
        <div className="scroll">
          <table className="tbl">
            <thead><tr><th>Email</th><th>Created</th><th>Admin</th></tr></thead>
            <tbody>
              {data.users.map((u) => (
                <tr key={u.id}>
                  <td>{u.email ?? u.username}</td>
                  <td>{new Date(u.createdAt).toLocaleDateString("en")}</td>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Admin: ${u.email ?? u.username}`}
                      checked={u.isAdmin}
                      disabled={u.id === user.id}
                      onChange={(e) => toggle(u.id, e.target.checked)}
                    />
                  </td>
                </tr>
              ))}
              {data.users.length === 0 && (<tr><td colSpan={3}>No accounts match.</td></tr>)}
            </tbody>
          </table>
        </div>
      )}
      {data && data.totalPages > 1 && (
        <div className="st-acts">
          <button type="button" className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
          <span className="hint">Page {page + 1} of {data.totalPages}</span>
          <button type="button" className="btn" disabled={page + 1 >= data.totalPages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </Section>
  );
}

// Appearance: theme, accent colour, font and display currency. Kept in this browser (localStorage ub.prefs; the theme
// in ub.theme, through public/theme.js), applied at once: theme.js sets the accent and font on <html>, app.js redraws
// amounts in the chosen currency at the euro rates of the user's last sync.
type Prefs = { accent?: string; font?: string; currency?: string };
const PREFS_KEY = "ub.prefs";
const readPrefs = (): Prefs => { try { return JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") || {}; } catch { return {}; } };
const ACCENTS = [
  ["orange", "Orange", "#E0552F"],
  ["blue", "Blue", "#2F6FEB"],
  ["green", "Green", "#1A8F5A"],
  ["teal", "Teal", "#0E8A8A"],
  ["pink", "Pink", "#D03F74"],
  ["graphite", "Graphite", "#33363B"],
] as const;
const FONTS = [
  ["jakarta", "Plus Jakarta Sans", '"Plus Jakarta Sans", sans-serif'],
  ["inter", "Inter", '"Inter", sans-serif'],
  ["grotesk", "Space Grotesk", '"Space Grotesk", sans-serif'],
  ["system", "System", "ui-sans-serif, system-ui, -apple-system, sans-serif"],
  ["mono", "Monospace", "ui-monospace, Menlo, monospace"],
] as const;
const THEMES = [["system", "Match the system"], ["light", "Light"], ["dark", "Dark"]] as const;
const curName = (c: string) => { try { return new Intl.DisplayNames(["en"], { type: "currency" }).of(c) ?? c; } catch { return c; } };

function Choice({ on, onPick, children }: { on: boolean; onPick: () => void; children: ReactNode }) {
  return <button type="button" role="radio" aria-checked={on} className="ap-opt" onClick={onPick}>{children}</button>;
}

function Appearance() {
  const [prefs, setPrefs] = useState<Prefs>(readPrefs);
  const ubTheme = typeof window !== "undefined" ? (window as any).ubTheme : null;
  const [theme, setTheme] = useState<string>(() => ubTheme?.choice?.() ?? "system");
  const fx = useQuery(getFxRates, undefined, { retry: false });
  const rates = fx.data?.rates ?? { EUR: 1 };
  const save = (p: Prefs) => {
    const next = { ...readPrefs(), ...p };
    setPrefs(next);
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* private mode: this visit only */ }
    window.dispatchEvent(new Event("ub:prefs"));
  };
  const pickTheme = (t: string) => { ubTheme?.set?.(t); setTheme(t); };
  const accent = prefs.accent ?? "orange", font = prefs.font ?? "jakarta", currency = prefs.currency ?? "EUR";
  const codes = Object.keys(rates).sort((a, b) => (a === "EUR" ? -1 : b === "EUR" ? 1 : a.localeCompare(b)));
  return (
    <Section id="st-look" title="Appearance" hint="How the dashboard looks in this browser.">
      <div className="ap-row">
        <strong id="ap-theme">Theme</strong>
        <div className="ap-opts" role="radiogroup" aria-labelledby="ap-theme">
          {THEMES.map(([id, label]) => <Choice key={id} on={theme === id} onPick={() => pickTheme(id)}>{label}</Choice>)}
        </div>
      </div>
      <div className="ap-row">
        <strong id="ap-accent">Accent colour</strong>
        <span>Buttons, charts and highlights. The logo stays orange.</span>
        <div className="ap-opts" role="radiogroup" aria-labelledby="ap-accent">
          {ACCENTS.map(([id, label, hex]) => (
            <Choice key={id} on={accent === id} onPick={() => save({ accent: id })}><i className="ap-sw" style={{ background: hex }} />{label}</Choice>
          ))}
        </div>
      </div>
      <div className="ap-row">
        <strong id="ap-font">Font</strong>
        <div className="ap-opts" role="radiogroup" aria-labelledby="ap-font">
          {FONTS.map(([id, label, family]) => (
            <Choice key={id} on={font === id} onPick={() => save({ font: id })}><span className="ap-font" style={{ fontFamily: family }}>{label}</span></Choice>
          ))}
        </div>
      </div>
      <div className="ap-row">
        <label htmlFor="ap-cur"><strong>Currency</strong></label>
        <span>Revenue is collected in euros and shown in this currency at the rates of your last sync{fx.data?.at ? ` (${day(fx.data.at)})` : ""}.</span>
        <select id="ap-cur" className="ap-sel" value={rates[currency] ? currency : "EUR"} onChange={(e) => save({ currency: e.target.value })} disabled={fx.isLoading}>
          {codes.map((c) => <option key={c} value={c}>{c} · {curName(c)}</option>)}
        </select>
      </div>
    </Section>
  );
}
