import { useState } from "react";
import { logout } from "wasp/client/auth";
import { setAlertEmails } from "wasp/client/operations";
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
