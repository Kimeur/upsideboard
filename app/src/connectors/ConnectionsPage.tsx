import { useState, type FormEvent } from "react";
import {
  addAscConnection,
  createLiveHook,
  deleteLiveHook,
  getLiveHook,
  deleteConnection,
  getConnections,
  getDownloads,
  removeAdsAccess,
  removePlayAccess,
  setAdsAccess,
  setPlayAccess,
  startAdsKey,
  syncConnection,
  testConnection,
  useQuery,
} from "wasp/client/operations";
import { config } from "wasp/client";
import { Seo } from "../site/Seo";
import { SELF_HOSTED } from "../site/edition";
import type { PublicConnection } from "./operations";
// App Store Connect screens for the key steps, with the account's own names and ids blurred out.
import ascKeysList from "./guide/asc-keys-list.webp";
import ascKeyGenerate from "./guide/asc-key-generate.webp";
import ascKeyRole from "./guide/asc-key-role.webp";
import ascKeyIds from "./guide/asc-key-ids.webp";
import ascVendor from "./guide/asc-vendor.webp";

const ASC_KEYS_URL = "https://appstoreconnect.apple.com/access/integrations/api";
const ASC_VENDOR_URL = "https://appstoreconnect.apple.com/itc/payments_and_financial_reports";
const GCP_SA_URL = "https://console.cloud.google.com/iam-admin/serviceaccounts";
const GCP_API_URL = "https://console.cloud.google.com/apis/library/playdeveloperreporting.googleapis.com";
const PLAY_CONSOLE_URL = "https://play.google.com/console";
const ADS_URL = "https://app-ads.apple.com/cm/app";

const fmtDate = (d: Date | string | null) =>
  d ? new Date(d).toLocaleString("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never";
const fmtNum = (n: number) => n.toLocaleString("en");
const errMessage = (e: unknown) =>
  (e as { data?: { message?: string } })?.data?.message ?? (e as Error)?.message ?? "Something went wrong.";

function Chart({ series, label }: { series: number[]; label: string }) {
  const w = 640, h = 180, p = 8;
  if (series.length < 2) return null;
  const max = Math.max(...series, 1);
  const pts = series.map((v, i) => [p + (i * (w - 2 * p)) / (series.length - 1), h - p - (v / max) * (h - 2 * p)] as const);
  const d = pts.map(([x, y], i) => (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1)).join(" ");
  return (
    <svg className="chart" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} preserveAspectRatio="none">
      {[0.25, 0.5, 0.75].map((g) => (<line key={g} className="grid" x1={0} x2={w} y1={h * g} y2={h * g} />))}
      <path className="area" d={`${d} L ${w - p} ${h - p} L ${p} ${h - p} Z`} />
      <path className="line" d={d} />
    </svg>
  );
}

function statusText(c: PublicConnection) {
  if (c.status === "syncing") return "Fetching up to six months of App Store reports. The first sync takes 5 to 15 minutes; the dashboard fills in by itself.";
  if (c.status === "broken") return "Not syncing: fix the key, then test it again.";
  if (c.status === "error") return "The last sync failed. It is tried again every 4 hours, or now with Sync now.";
  if (c.status === "ok") return `Synced ${fmtDate(c.lastSyncAt)}.`;
  return "Waiting for the first sync.";
}

// Google Play on top of an App Store key: its figures are matched to the same apps (same bundle id, or the same
// last part of it), in the same dashboard.
function PlayAccess({ c }: { c: PublicConnection }) {
  const [open, setOpen] = useState(false);
  const [serviceAccount, setServiceAccount] = useState("");
  const [fileName, setFileName] = useState("");
  const [bucket, setBucket] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setServiceAccount(await file.text());
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await setPlayAccess({ id: c.id, serviceAccount, bucket });
      setNote(r.warning ?? `Google Play connected: ${r.packages} ${r.packages === 1 ? "app" : "apps"} seen. The figures appear in the dashboard after this sync.`);
      setServiceAccount("");
      setFileName("");
      setOpen(false);
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm("Remove Google Play from this key? The service account and the Play figures are deleted from this server.")) return;
    setBusy(true);
    setError(null);
    try {
      await removePlayAccess({ id: c.id });
      setNote(null);
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (c.playBucket) {
    return (
      <div className="conn-play">
        <p className="msg">Google Play: bulk reports from {c.playBucket}.</p>
        {note && <p className="msg" role="status">{note}</p>}
        {error && <p className="msg err" role="alert">{error}</p>}
        <button type="button" className="btn gh sm" disabled={busy} onClick={remove}>Remove Google Play</button>
      </div>
    );
  }
  if (!open) {
    return (
      <div className="conn-play">
        <button type="button" className="btn gh sm" onClick={() => setOpen(true)} aria-expanded={false}>Add Google Play</button>
      </div>
    );
  }
  return (
    <div className="conn-play">
      <ol className="steps">
        <li>
          In <a href={GCP_SA_URL} target="_blank" rel="noreferrer">Google Cloud, Service accounts</a>, create a service account (no role needed), then Keys, Add key, JSON. In the same project, enable the <a href={GCP_API_URL} target="_blank" rel="noreferrer">Google Play Developer Reporting API</a> and the Google Play Android Developer API.
        </li>
        <li>
          In <a href={PLAY_CONSOLE_URL} target="_blank" rel="noreferrer">Play Console</a>, Users and permissions, invite the service account's email with <strong>View app information and download bulk reports</strong> and <strong>View financial data</strong>. Both only read.
        </li>
        <li>In Play Console, Download reports, Statistics, click Copy Cloud Storage URI and paste it below.</li>
      </ol>
      <form className="form conn-form" onSubmit={submit}>
        <label className="fld">
          <span>Service account key (.json)</span>
          <input type="file" accept=".json,application/json" required onChange={(e) => onFile(e.target.files?.[0])} />
          {fileName && <span className="msg">{fileName}</span>}
        </label>
        <label className="fld">
          Cloud Storage URI
          <input value={bucket} onChange={(e) => setBucket(e.target.value)} required autoComplete="off" spellCheck={false} placeholder="gs://pubsite_prod_1234567890123456789/stats/" />
        </label>
        {error && <p className="msg err" role="alert">{error}</p>}
        <div className="conn-a">
          <button type="submit" className="btn" disabled={busy}>{busy ? "Checking with Google…" : "Test and add"}</button>
          <button type="button" className="btn gh sm" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
        </div>
        <p className="fine">The key is checked with Google, then encrypted on this server and never shown again. Upsideboard reads installs, store listing visits, crashes, ratings, sales and reviews.</p>
      </form>
    </div>
  );
}

// Apple Ads, for keyword popularity. The server makes the key pair: only the public half is shown, to paste into
// Apple Ads; the ids Apple then gives are entered here. A key made elsewhere can be pasted instead.
function AdsAccess({ c }: { c: PublicConnection }) {
  const [open, setOpen] = useState(false);
  const [own, setOwn] = useState(false);
  const [clientId, setClientId] = useState("");
  const [teamId, setTeamId] = useState("");
  const [keyId, setKeyId] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const act = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await act(async () => {
      const r = await setAdsAccess({ id: c.id, clientId, teamId, keyId, ...(own ? { privateKey } : {}) });
      setNote(`Apple Ads connected: ${r.account}. The terms to aim for appear in the dashboard within the hour.`);
      setPrivateKey("");
      setOpen(false);
    })();
  };
  const remove = act(async () => {
    if (!window.confirm("Remove Apple Ads from this key? Its key and the terms to aim for are deleted from this server.")) return;
    await removeAdsAccess({ id: c.id });
    setNote(null);
  });
  const copy = async () => {
    if (!c.adsPublicKey) return;
    await navigator.clipboard.writeText(c.adsPublicKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (c.adsAccount) {
    return (
      <div className="conn-play">
        <p className="msg">Apple Ads: {c.adsAccount}, for search popularity.</p>
        {note && <p className="msg" role="status">{note}</p>}
        {error && <p className="msg err" role="alert">{error}</p>}
        <button type="button" className="btn gh sm" disabled={busy} onClick={remove}>Remove Apple Ads</button>
      </div>
    );
  }
  if (!open) {
    return (
      <div className="conn-play">
        <button type="button" className="btn gh sm" onClick={() => setOpen(true)} aria-expanded={false}>Add Apple Ads</button>
        <p className="fine">Optional. Gives search popularity, the terms to aim for and related searches. No campaign needed.</p>
      </div>
    );
  }
  return (
    <div className="conn-play">
      <ol className="steps">
        <li>
          In <a href={ADS_URL} target="_blank" rel="noreferrer">Apple Ads</a>, Account settings, User management, invite a user with the <strong>API Read Only</strong> role (an email address you can open), and accept the invitation.
        </li>
        <li>
          Signed in as that user, in Account settings, API, paste the public key below and save. Apple then shows a client ID, a team ID and a key ID.
        </li>
        <li>Enter the three ids here.</li>
      </ol>
      {!own &&
        (c.adsPublicKey ? (
          <div className="fld">
            <span>Public key (paste it in Apple Ads)</span>
            <textarea readOnly rows={5} value={c.adsPublicKey} spellCheck={false} onFocus={(e) => e.currentTarget.select()} />
            <div className="conn-a">
              <button type="button" className="btn gh sm" onClick={copy}>{copied ? "Copied" : "Copy"}</button>
              <button type="button" className="btn gh sm" disabled={busy} onClick={act(async () => { await startAdsKey({ id: c.id }); })}>Make a new key pair</button>
            </div>
          </div>
        ) : (
          <div className="conn-a">
            <button type="button" className="btn" disabled={busy} onClick={act(async () => { await startAdsKey({ id: c.id }); })}>{busy ? "Making the key…" : "Make a key pair"}</button>
          </div>
        ))}
      <form className="form conn-form" onSubmit={submit}>
        <label className="fld">
          Client ID
          <input value={clientId} onChange={(e) => setClientId(e.target.value)} required autoComplete="off" spellCheck={false} placeholder="SEARCHADS.1a2b3c4d-…" />
        </label>
        <label className="fld">
          Team ID
          <input value={teamId} onChange={(e) => setTeamId(e.target.value)} required autoComplete="off" spellCheck={false} placeholder="SEARCHADS.1a2b3c4d-…" />
        </label>
        <label className="fld">
          Key ID
          <input value={keyId} onChange={(e) => setKeyId(e.target.value)} required autoComplete="off" spellCheck={false} placeholder="1a2b3c4d-…" />
        </label>
        <label className="box">
          <input type="checkbox" checked={own} onChange={(e) => setOwn(e.target.checked)} /> I made the key pair myself
        </label>
        {own && (
          <label className="fld">
            Private key (.pem)
            <textarea value={privateKey} onChange={(e) => setPrivateKey(e.target.value)} required rows={5} autoComplete="off" spellCheck={false} placeholder="-----BEGIN EC PRIVATE KEY-----" />
          </label>
        )}
        {error && <p className="msg err" role="alert">{error}</p>}
        <div className="conn-a">
          <button type="submit" className="btn" disabled={busy || (!own && !c.adsPublicKey)}>{busy ? "Checking with Apple…" : "Test and add"}</button>
          <button type="button" className="btn gh sm" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
        </div>
        <p className="fine">The private key stays encrypted on this server and is never shown. Upsideboard only reads search popularity and keyword suggestions: it never creates or changes a campaign.</p>
      </form>
    </div>
  );
}

function ConnectionRow({ c }: { c: PublicConnection }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = (name: string, fn: () => Promise<unknown>) => async () => {
    setBusy(name);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <li className="conn">
      <div className="conn-h">
        <strong>{c.label}</strong>
        <span className={"conn-s " + c.status}>{c.status === "broken" ? "needs attention" : c.status === "error" ? "sync failed" : c.status === "ok" ? "connected" : "syncing"}</span>
      </div>
      <p className="msg">Key {c.keyId}, vendor {c.vendorNumber}. {statusText(c)}</p>
      {c.lastError && <p className="msg err" role="alert">{c.lastError}</p>}
      {error && <p className="msg err" role="alert">{error}</p>}
      <div className="conn-a">
        <button type="button" className="btn gh sm" disabled={!!busy} onClick={run("test", () => testConnection({ id: c.id }))}>
          {busy === "test" ? "Testing…" : "Test the key"}
        </button>
        <button type="button" className="btn gh sm" disabled={!!busy || c.status === "syncing"} onClick={run("sync", () => syncConnection({ id: c.id }))}>
          Sync now
        </button>
        <button
          type="button"
          className="btn gh sm"
          disabled={!!busy}
          onClick={run("delete", async () => {
            if (window.confirm(`Remove ${c.label}? Its key and the figures fetched with it are deleted from this server.`)) {
              await deleteConnection({ id: c.id });
            }
          })}
        >
          Remove
        </button>
      </div>
      <PlayAccess c={c} />
      <AdsAccess c={c} />
    </li>
  );
}

// A screenshot under a step: opens full size in a new tab, for the small print.
function Shot({ src, w, h, alt }: { src: string; w: number; h: number; alt: string }) {
  return (
    <a className="shot" href={src} target="_blank" rel="noreferrer">
      <img src={src} width={w} height={h} alt={alt} loading="lazy" decoding="async" />
    </a>
  );
}

function AddAscForm({ canSave }: { canSave: boolean }) {
  const [issuerId, setIssuerId] = useState("");
  const [keyId, setKeyId] = useState("");
  const [vendorNumber, setVendorNumber] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setPrivateKey(await file.text());
    const m = /AuthKey_([A-Z0-9]{10})\.p8$/i.exec(file.name);
    if (m && !keyId) setKeyId(m[1]!.toUpperCase());
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await addAscConnection({ issuerId, keyId, vendorNumber, privateKey });
      setDone(true);
      setPrivateKey("");
      setFileName("");
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <p className="done" role="status">
        Key saved and working. Upsideboard is fetching up to six months of App Store reports: the first sync takes 5 to 15 minutes, then the <a href="/dashboard">dashboard</a> fills in by itself.{" "}
        <button type="button" className="btn gh sm" onClick={() => setDone(false)}>Add another key</button>
      </p>
    );
  }

  return (
    <div className="conn-add">
      <ol className="steps">
        <li>
          In App Store Connect, open <a href={ASC_KEYS_URL} target="_blank" rel="noreferrer">Users and Access, Integrations, App Store Connect API</a>, tab Team Keys. You need the Account Holder or an Admin to create a key.
          <Shot src={ascKeysList} w={2000} h={793} alt="The Team Keys tab in App Store Connect, with the plus button next to Active circled." />
        </li>
        <li>
          Click the plus button, name the key Upsideboard, open Access and choose the role <strong>Sales and Reports</strong>. Upsideboard only reads reports, and that role can't change your apps. Then click Generate.
          <div className="shots">
            <Shot src={ascKeyGenerate} w={1392} h={702} alt="The Generate API Key window: a Name field, and the Access field circled." />
            <Shot src={ascKeyRole} w={404} h={452} alt="The list of roles, with Sales and Reports circled." />
          </div>
        </li>
        <li>
          Download the key from its row. Apple lets you download the .p8 file once only: keep a copy somewhere safe. Copy the Issuer ID shown above the list and the key's Key ID.
          <Shot src={ascKeyIds} w={2000} h={793} alt="The Team Keys tab with the Issuer ID and the Key ID column circled." />
        </li>
        <li>
          Open <a href={ASC_VENDOR_URL} target="_blank" rel="noreferrer">Payments and Financial Reports</a> and copy the vendor number shown at the top left, under your name.
          <Shot src={ascVendor} w={1920} h={244} alt="Payments and Financial Reports, with the vendor number under the account name circled." />
        </li>
      </ol>
      <form className="form conn-form" onSubmit={submit}>
        <label className="fld">
          <span>Key file (AuthKey_….p8)</span>
          <input type="file" accept=".p8" required onChange={(e) => onFile(e.target.files?.[0])} />
          {fileName && <span className="msg">{fileName}</span>}
        </label>
        <label className="fld">
          Issuer ID
          <input value={issuerId} onChange={(e) => setIssuerId(e.target.value)} required autoComplete="off" spellCheck={false} placeholder="69a6de70-03db-47e3-e053-5b8c7c11a4d1" />
        </label>
        <label className="fld">
          Key ID
          <input value={keyId} onChange={(e) => setKeyId(e.target.value.toUpperCase())} required autoComplete="off" spellCheck={false} placeholder="2X9R4HXF34" />
        </label>
        <label className="fld">
          Vendor number
          <input value={vendorNumber} onChange={(e) => setVendorNumber(e.target.value)} required inputMode="numeric" autoComplete="off" placeholder="89012345" />
        </label>
        {error && <p className="msg err" role="alert">{error}</p>}
        <button type="submit" className="btn" disabled={busy || !canSave}>
          {busy ? "Testing the key with Apple…" : "Test and connect"}
        </button>
        <p className="fine">
          {SELF_HOSTED
            ? "The key is checked with Apple, then encrypted and kept on this server. It is never shown again."
            : "The key is checked with Apple, then encrypted on our server. It is never shown again, and you can remove it at any time."}{" "}
          Apple keys can't be made read-only. Upsideboard reads your reports; the one thing it asks Apple to create is the Analytics report request for each app that has none yet (Admin keys only), so Apple starts making impressions, page views and sessions reports.
        </p>
      </form>
    </div>
  );
}

const RC_WEBHOOKS_URL = "https://app.revenuecat.com/";

// RevenueCat: one webhook per account. Its secret is shown once, right after it is made.
function RevenueCatHook() {
  const hook = useQuery(getLiveHook);
  const [made, setMade] = useState<{ id: string; secret: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const urlOf = (id: string) => `${config.apiUrl.replace(/\/$/, "")}/hooks/revenuecat/${id}`;
  const run = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const make = run(async () => setMade(await createLiveHook()));
  const remove = run(async () => {
    if (!window.confirm("Remove the RevenueCat webhook? RevenueCat's calls will be refused and the events received are deleted from this server.")) return;
    await deleteLiveHook();
    setMade(null);
  });
  const h = hook.data;
  return (
    <section aria-labelledby="rc-h">
      <h2 id="rc-h" className="hd">RevenueCat (live purchases)</h2>
      <p>RevenueCat can tell Upsideboard about every trial, purchase, renewal, cancellation and refund as it happens. They show in the dashboard's Live view within 20 seconds.</p>
      {made && (
        <div className="conn-add">
          <ol className="steps">
            <li>In <a href={RC_WEBHOOKS_URL} target="_blank" rel="noreferrer">RevenueCat</a>, open your project, then Integrations, Webhooks, and add a new webhook.</li>
            <li>Paste the URL and the Authorization header value shown here. Send events for production (sandbox purchases are not shown), all apps, all event types.</li>
            <li>Click Send test event: this page then shows when it arrived.</li>
          </ol>
          <div className="form conn-form">
            <label className="fld">
              Webhook URL
              <input readOnly value={urlOf(made.id)} onFocus={(e) => e.currentTarget.select()} spellCheck={false} />
            </label>
            <label className="fld">
              Authorization header value
              <input readOnly value={made.secret} onFocus={(e) => e.currentTarget.select()} spellCheck={false} />
            </label>
            <p className="fine">Copy the Authorization value now: it is shown this once. If you lose it, make a new one below.</p>
          </div>
        </div>
      )}
      {h && !made && (
        <p className="msg">
          Webhook URL <code>{urlOf(h.id)}</code>. {h.lastEventAt ? `Last event received ${fmtDate(h.lastEventAt)}.` : "No event received yet: send a test event from RevenueCat."}
        </p>
      )}
      {error && <p className="msg err" role="alert">{error}</p>}
      <div className="conn-a">
        {!h && !made ? (
          <button type="button" className="btn" disabled={busy} onClick={make}>Make the webhook</button>
        ) : (
          <>
            {h && !made && <button type="button" className="btn gh sm" disabled={busy} onClick={make}>New Authorization value</button>}
            <button type="button" className="btn gh sm" disabled={busy} onClick={remove}>Remove</button>
          </>
        )}
      </div>
    </section>
  );
}

export function ConnectionsPage() {
  const syncing = (data?: { connections: PublicConnection[] }) => data?.connections.some((c) => c.status === "syncing");
  // Poll while a sync runs. react-query passes the data (v4) or the query (v5): accept both.
  const conns = useQuery(getConnections, undefined, {
    refetchInterval: (arg: unknown) => {
      const a = arg as { state?: { data?: { connections: PublicConnection[] } } } | { connections: PublicConnection[] } | undefined;
      const data = a && "state" in a ? a.state?.data : (a as { connections: PublicConnection[] } | undefined);
      return syncing(data) ? 5000 : false;
    },
  });
  const [days, setDays] = useState<30 | 90>(30);
  const downloads = useQuery(getDownloads, { days }, { refetchInterval: syncing(conns.data) ? 5000 : false });

  const list = conns.data?.connections ?? [];
  const dl = downloads.data;
  const total = dl ? dl.total.reduce((a, b) => a + b, 0) : 0;

  return (
    <main id="main" className="page wide">
      <Seo title="Connections | Upsideboard" description="Connect your App Store Connect account." path="/connections" noindex />
      <h1 className="hd">Connections</h1>

      {list.length > 0 && dl && dl.apps.length > 0 && (
        <section aria-labelledby="dl-h">
          <div className="conn-h">
            <h2 id="dl-h" className="hd">First-time downloads</h2>
            <div className="seg" role="group" aria-label="Period">
              {([30, 90] as const).map((d) => (
                <button key={d} type="button" className={"btn gh sm" + (d === days ? " on" : "")} aria-pressed={d === days} onClick={() => setDays(d)}>
                  {d} days
                </button>
              ))}
            </div>
          </div>
          <p className="big">{fmtNum(total)}</p>
          <p className="msg">From Apple's daily Sales reports, all countries and devices, {dl.dates[0]} to {dl.dates[dl.dates.length - 1]}.</p>
          {/* A plain link: the dashboard boots its own scripts on a full page load. */}
          <p className="msg"><a href="/dashboard">Open the dashboard</a> for impressions, conversion, revenue, countries and every app.</p>
          <Chart series={dl.total} label={`First-time downloads per day, last ${days} days`} />
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>App</th><th className="r">Downloads</th></tr></thead>
              <tbody>
                {dl.apps.map((a) => (<tr key={a.appleId}><td>{a.title}</td><td className="r">{fmtNum(a.units)}</td></tr>))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {list.length > 0 && (
        <section aria-labelledby="keys-h">
          <h2 id="keys-h" className="hd">Your keys</h2>
          <ul className="conns">{list.map((c) => <ConnectionRow key={c.id} c={c} />)}</ul>
        </section>
      )}

      <section aria-labelledby="add-h">
        <h2 id="add-h" className="hd">{list.length ? "Add another App Store Connect key" : "Connect App Store Connect"}</h2>
        <p>Four steps, about five minutes. Upsideboard then reads your daily sales reports and shows your downloads, app by app.</p>
        {conns.data && !conns.data.canSave && (
          <p className="msg err" role="alert">
            This install can't store keys yet. Its admin must add ENCRYPTION_KEY to the server's settings (generate it with <code>openssl rand -base64 32</code>) and restart it.
          </p>
        )}
        <AddAscForm canSave={conns.data?.canSave ?? false} />
      </section>
      {/* Also without a key, so a webhook made earlier can still be seen and removed. */}
      {conns.data && <RevenueCatHook />}
      <p className="msg"><a href="/account">Your account</a></p>
    </main>
  );
}
