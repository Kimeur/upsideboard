import { useState } from "react";
import { logout } from "wasp/client/auth";
import {
  createMcpKey,
  deleteMcpKey,
  getMcpKey,
  getPaginatedUsers,
  setAlertEmails,
  updateIsUserAdminById,
  useQuery,
} from "wasp/client/operations";
import type { User } from "wasp/entities";
import { useDebounce } from "../client/hooks/useDebounce";
import { SITE_URL } from "../site/config";
import { SELF_HOSTED } from "../site/edition";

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

export function SettingsView({ user }: { user: User }) {
  return (
    <>
      <article className="panel" aria-labelledby="h-st-acct">
        <header className="panel-h"><h2 id="h-st-acct">Account</h2></header>
        <dl className="st-facts">
          {user.email && (<><dt>Email</dt><dd>{user.email}</dd></>)}
          <dt>Member since</dt>
          <dd>{day(user.createdAt)}</dd>
          <dt>Plan</dt>
          <dd>{SELF_HOSTED ? "Self-hosted install." : "Early access. Nothing is billed before Upsideboard opens."}</dd>
        </dl>
        <div className="st-acts">
          <a className="btn" href="/connections">Connections</a>
          <button type="button" className="btn" onClick={() => logout()}>Log out</button>
        </div>
      </article>
      {user.email && <AlertEmails initial={user.alertEmails} />}
      <McpKey />
      <article className="panel" aria-labelledby="h-st-del">
        <header className="panel-h"><h2 id="h-st-del">Delete the account</h2></header>
        <p className="hint">
          {SELF_HOSTED ? (
            "To delete your account and everything attached to it, ask this install's admin."
          ) : (
            <>To delete your account and everything attached to it, write to <a href="mailto:hello@upsideboard.com">hello@upsideboard.com</a>.</>
          )}
        </p>
      </article>
    </>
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
    <article className="panel" aria-labelledby="h-st-mail">
      <header className="panel-h"><h2 id="h-st-mail">Emails</h2></header>
      <label className="st-check">
        <input type="checkbox" checked={on} disabled={busy} onChange={(e) => change(e.target.checked)} />
        Alerts after each sync, and a summary of each week
      </label>
      {error && <p role="alert" className="hint st-err">{error}</p>}
    </article>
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
    <article className="panel" aria-labelledby="h-st-mcp">
      <header className="panel-h">
        <h2 id="h-st-mcp">MCP key</h2>
        <p className="hint">Lets an AI assistant (Claude Code, Claude Desktop, Cursor, ...) read your apps' figures. Read-only.</p>
      </header>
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
    </article>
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
      <article className="panel"><p className="empty">This view is for admins.</p></article>
    );
  }
  return (
    <article className="panel" aria-labelledby="h-st-users">
      <header className="panel-h">
        <h2 id="h-st-users">Accounts</h2>
        <p className="hint">Accounts created with Upsideboard log-in. Waitlist entries are in Supabase, Table editor, waitlist.</p>
      </header>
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
    </article>
  );
}
