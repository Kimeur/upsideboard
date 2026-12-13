import { useState } from "react";
import { logout } from "wasp/client/auth";
import { createMcpKey, deleteMcpKey, getMcpKey, setAlertEmails, useQuery } from "wasp/client/operations";
import { CopyButton } from "../site/CopyButton";
import { SITE_URL } from "../site/config";
import type { User } from "wasp/entities";
import { Seo } from "../site/Seo";
import { SELF_HOSTED } from "../site/edition";

export function AccountPage({ user }: { user: User }) {
  return (
    <main id="main" className="page">
      <Seo title="Account | Upsideboard" description="Your Upsideboard account." path="/account" noindex />
      <h1 className="hd">Account</h1>
      <dl className="facts">
        {user.email && (<><dt>Email</dt><dd>{user.email}</dd></>)}
        <dt>Member since</dt>
        <dd>{new Date(user.createdAt).toLocaleDateString("en", { day: "numeric", month: "long", year: "numeric" })}</dd>
        <dt>Plan</dt>
        <dd>{SELF_HOSTED ? "Self-hosted install." : "Early access. Nothing is billed before Upsideboard opens."}</dd>
      </dl>
      <AlertEmails initial={user.alertEmails} hasEmail={!!user.email} />
      <McpKey />
      {SELF_HOSTED ? (
        <p>To delete your account and everything attached to it, ask this install's admin.</p>
      ) : (
        <p>
          To delete your account and everything attached to it, write to{" "}
          <a href="mailto:hello@upsideboard.com">hello@upsideboard.com</a>.
        </p>
      )}
      <p><a href="/connections">Your connections</a></p>
      <p><button type="button" className="btn gh sm" onClick={() => logout()}>Log out</button></p>
    </main>
  );
}

// Alerts and the weekly summary by email: the account's own switch.
function AlertEmails({ initial, hasEmail }: { initial: boolean; hasEmail: boolean }) {
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!hasEmail) return null;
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
    <section aria-labelledby="h-mail">
      <h2 id="h-mail">Emails</h2>
      <label className="box">
        <input type="checkbox" checked={on} disabled={busy} onChange={(e) => change(e.target.checked)} />{" "}
        Alerts after each sync, and a summary of each week
      </label>
      {error && <p role="alert" className="fine">{error}</p>}
    </section>
  );
}

const fmtDate = (d: Date | string) =>
  new Date(d).toLocaleString("en", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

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
    <section aria-labelledby="h-mcp">
      <h2 id="h-mcp">MCP key</h2>
      <p>
        Lets an AI assistant (Claude Code, Claude Desktop, Cursor, ...) read your apps' figures. Read-only. Address:{" "}
        <code>{endpoint}</code>
      </p>
      {fresh && (
        <div role="status">
          <p><strong>Your new key, shown once.</strong> Anyone with it can read your figures: keep it out of code and shared files.</p>
          <p><code style={{ wordBreak: "break-all" }}>{fresh}</code> <CopyButton text={fresh} label="Copy key" /></p>
        </div>
      )}
      {isLoading ? null : info ? (
        <p>
          Key <code>{info.prefix}...</code>, made {fmtDate(info.createdAt)}, {info.lastUsedAt ? `last used ${fmtDate(info.lastUsedAt)}` : "not used yet"}.
        </p>
      ) : (
        !fresh && <p>No key yet.</p>
      )}
      <p>
        <button type="button" className="btn gh sm" disabled={busy || isLoading} onClick={make}>{info ? "Make a new key" : "Make a key"}</button>{" "}
        {info && <button type="button" className="btn gh sm" disabled={busy} onClick={remove}>Delete</button>}
      </p>
      {error && <p role="alert" className="fine">{error}</p>}
      <p>Claude Code:</p>
      <p><code style={{ wordBreak: "break-all" }}>{command}</code> <CopyButton text={command} label="Copy command" /></p>
      <p className="fine">
        Other assistants and the full list of tools: <a href="https://github.com/Kimeur/upsideboard/blob/main/MCP.md">MCP.md</a>.
      </p>
    </section>
  );
}
