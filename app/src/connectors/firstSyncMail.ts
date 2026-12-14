// The one email sent when a key's first sync has finished: the dashboard is ready. Pure (no Wasp, no network) so it
// can be tested; the caller passes the house layout (wrap, src/auth/email-and-pass/emails.ts) and sends it.
// Sent whatever the alert-emails setting: it is a one-off the person started by adding the key.

const esc = (t: string) =>
  t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function firstSyncMail(args: {
  to: string;
  label: string;
  keyId: string;
  apps: number;
  base: string;
  wrap: (body: string) => string;
}): { to: string; subject: string; text: string; html: string } {
  const site = String(args.base || "").replace(/\/+$/, "");
  const dash = `${site}/dashboard`;
  const apps = args.apps === 1 ? "1 app" : `${args.apps} apps`;
  const what = args.apps > 0 ? `${apps}, up to six months back` : "your account";
  const who = `${args.label} (key ${args.keyId})`;
  return {
    to: args.to,
    subject: "Your App Store figures are in",
    text:
      `Upsideboard finished reading the App Store reports for ${who}: ${what}.\n\n` +
      `Open the dashboard: ${dash}\n\n` +
      "From now on it refreshes by itself every 4 hours. Alerts and the weekly summary come by email, unless you turn them off in Settings.",
    html: args.wrap(
      `<p>Upsideboard finished reading the App Store reports for <b>${esc(who)}</b>: ${esc(what)}.</p>` +
        `<p><a href="${esc(dash)}">Open the dashboard</a></p>` +
        "<p>From now on it refreshes by itself every 4 hours. Alerts and the weekly summary come by email, unless you turn them off in Settings.</p>",
    ),
  };
}
