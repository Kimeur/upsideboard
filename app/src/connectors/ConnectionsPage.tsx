import type { User } from "wasp/entities";
import { signedIn } from "../dashboard/signedIn";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type TouchEvent } from "react";
import {
  addAscConnection,
  createLiveHook,
  deleteLiveHook,
  getLiveHook,
  deleteConnection,
  finishAdmob,
  getConnections,
  removeAdmobAccess,
  removeAdsAccess,
  removePlayAccess,
  setAdsAccess,
  setPlayAccess,
  startAdmob,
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
import { SourceIcon } from "./SourceIcon";
import { Logo } from "../site/Logo";
import { ThemeToggle } from "../site/ThemeToggle";
import ascKeyGenerate from "./guide/asc-key-generate.webp";
import ascKeyRole from "./guide/asc-key-role.webp";
import ascKeyIds from "./guide/asc-key-ids.webp";
import ascVendor from "./guide/asc-vendor.webp";
// Apple Ads screens: personal data replaced, French screens translated, numbered like the step text.
import adsMainSettings from "./guide/ads-main-settings.webp";
import adsAddUsers from "./guide/ads-add-users.webp";
import adsInvite from "./guide/ads-invite.webp";
import adsSecondId from "./guide/ads-second-id.webp";
import adsApiKey from "./guide/ads-api-key.webp";
import adsApiIds from "./guide/ads-api-ids.webp";
// Google Play and Google Cloud screens: names and ids replaced, numbered like the step text.
import playGcpKey from "./guide/play-gcp-key.webp";
import playGcpJson from "./guide/play-gcp-json.webp";
import playGcpApi from "./guide/play-gcp-api.webp";
import playUsers from "./guide/play-users.webp";
import playInvite from "./guide/play-invite.webp";
import playAccess from "./guide/play-access.webp";
import playPerms from "./guide/play-perms.webp";
import playUri from "./guide/play-uri.webp";

const ASC_KEYS_URL = "https://appstoreconnect.apple.com/access/integrations/api";
const ASC_VENDOR_URL = "https://appstoreconnect.apple.com/itc/payments_and_financial_reports";
const GCP_SA_URL = "https://console.cloud.google.com/iam-admin/serviceaccounts";
const GCP_API_URL = "https://console.cloud.google.com/apis/library/playdeveloperreporting.googleapis.com";
const PLAY_CONSOLE_URL = "https://play.google.com/console";
const ADS_URL = "https://app-ads.apple.com/cm/app";

const fmtDate = (d: Date | string | null) =>
  d ? new Date(d).toLocaleString("en", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "never";
const errMessage = (e: unknown) =>
  (e as { data?: { message?: string } })?.data?.message ?? (e as Error)?.message ?? "Something went wrong.";

const MIN = 60_000;
const fmtTime = (d: Date | string | number) => {
  const t = new Date(d);
  return t.toDateString() === new Date().toDateString()
    ? t.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" })
    : fmtDate(t);
};
// The scheduled full sync: every 4 hours at :17 UTC. A failed one is run again at the next hour (syncJob.ts): pass 1.
function nextScheduled(now: number, everyHours = 4) {
  const d = new Date(now);
  d.setUTCMinutes(17, 0, 0);
  while (d.getTime() <= now || d.getUTCHours() % everyHours) d.setUTCHours(d.getUTCHours() + 1);
  return d;
}
// A first sync takes 5 to 15 minutes; past 30 the job was most likely cut (a deploy restarts the server).
const STUCK_AFTER = 30 * MIN;
// When a key's running sync started, as this browser saw it: the server keeps no start time. Set on Sync now / Start
// again, or when the page first sees the key syncing (trackStarts), cleared when it stops. A key added under 30
// minutes ago with no figures is on its first sync, started when it was added.
const startKey = (id: string) => `ub-sync-start-${id}`;
const store = {
  get: (id: string) => {
    try {
      return Number(localStorage.getItem(startKey(id))) || 0;
    } catch {
      return 0;
    }
  },
  set: (id: string, t: number) => {
    try {
      localStorage.setItem(startKey(id), String(t));
    } catch {
      /* private mode */
    }
  },
  drop: (id: string) => {
    try {
      localStorage.removeItem(startKey(id));
    } catch {
      /* private mode */
    }
  },
};
const markStarted = (id: string) => store.set(id, Date.now());
const fromAdded = (c: PublicConnection) => !c.lastSyncAt && Date.now() - new Date(c.createdAt).getTime() < STUCK_AFTER;
// A mark from before the last finished sync belongs to an earlier run.
const validMark = (c: PublicConnection) => {
  const mark = store.get(c.id);
  return mark && (!c.lastSyncAt || mark > new Date(c.lastSyncAt).getTime()) ? mark : 0;
};
function syncStart(c: PublicConnection) {
  return validMark(c) || (fromAdded(c) ? new Date(c.createdAt).getTime() : Date.now());
}
function trackStarts(list: PublicConnection[]) {
  for (const c of list) {
    if (c.status !== "syncing") store.drop(c.id);
    else if (!validMark(c)) store.set(c.id, syncStart(c));
  }
}

// One state per key, from its status, its last sync and its error (never the status alone):
// first/stuck: first sync running; idle: never synced and nothing running; resync: a later sync running;
// ok: synced (lastError then is a Google Play problem, the App Store part worked); error: last sync failed, retried;
// broken: Apple refused the key more than once (or at the first sync); retried at each full sync.
type KeyState = "first" | "stuck" | "idle" | "ok" | "resync" | "error" | "broken";
function keyState(c: PublicConnection, now: number): KeyState {
  if (c.status === "broken") return "broken";
  if (c.status === "error") return "error";
  if (c.status === "syncing") {
    if (now - syncStart(c) > STUCK_AFTER) return "stuck";
    return c.lastSyncAt ? "resync" : "first";
  }
  return c.lastSyncAt ? "ok" : "idle";
}
// Worst first: what the left list says when there are several keys.
const RANK: KeyState[] = ["broken", "error", "stuck", "first", "idle", "resync", "ok"];
const firstRun = (s: KeyState) => s === "first" || s === "stuck";

// Setup steps shown one at a time, each field on the step that shows where to find its value; "Show all steps" lays
// them out one under the other. No `required`: a field on a hidden step can't take the browser's focus, so what's
// missing ([name, step]) is listed and the step that holds it is opened. Used for App Store Connect, Google Play and
// Apple Ads.
type SetupStep = { title: string; body: ReactNode };
// The step shown is kept in the address (#asc-3, #play-2): a reload, going back to the page or a shared link opens it.
const hashStep = (source: string) => {
  const m = typeof window === "undefined" ? null : /^#([a-z]+)-(\d+)$/.exec(window.location.hash);
  return m && m[1] === source ? Number(m[2]) - 1 : 0;
};
function StepCarousel(props: {
  label: string;
  // The source this carousel belongs to, for the address.
  source: string;
  steps: SetupStep[];
  missing: [string, number][];
  error: string | null;
  setError: (e: string | null) => void;
  busy: boolean;
  busyText: string;
  submitText: string;
  canSubmit?: boolean;
  onSubmit: () => Promise<void>;
  onCancel?: () => void;
}) {
  const { steps, missing, error, setError, busy } = props;
  const last = steps.length - 1;
  const [step, setStep] = useState(() => Math.max(0, Math.min(last, hashStep(props.source))));
  const [all, setAll] = useState(false);
  const go = (i: number) => {
    const n = Math.max(0, Math.min(last, i));
    setStep(n);
    window.history.replaceState(null, "", `#${props.source}-${n + 1}`);
  };
  // Swipe left or right on a touch screen moves one step; a mostly vertical move is a scroll, a field keeps its own.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    const t = e.touches[0];
    touch.current = all || !t || (e.target as HTMLElement).closest("input,textarea") ? null : { x: t.clientX, y: t.clientY };
  };
  const onTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const t = e.changedTouches[0], from = touch.current;
    touch.current = null;
    if (!from || !t) return;
    const dx = t.clientX - from.x, dy = t.clientY - from.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) go(step + (dx < 0 ? 1 : -1));
  };
  const atEnd = all || step === last;
  const stepDone = (i: number) => i < step && !missing.some(([, s]) => s === i);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!atEnd) return go(step + 1);
    if (missing.length) {
      setError(`Missing: ${missing.map(([n]) => n).join(", ")}.`);
      if (!all) go(missing[0]![1]);
      return;
    }
    setError(null);
    await props.onSubmit();
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (all || (e.target as HTMLElement).closest("input,textarea,button")) return;
    if (e.key === "ArrowRight") go(step + 1);
    if (e.key === "ArrowLeft") go(step - 1);
  };
  return (
    <form className={"cx-car" + (all ? " all" : "")} onSubmit={submit} noValidate aria-roledescription={all ? undefined : "carousel"} aria-label={props.label}>
      <div className="cx-car-top">
        <span className="msg">
          {all ? `All ${steps.length} steps` : <>Step <b>{step + 1}</b> of {steps.length} · {steps[step]!.title}</>}
        </span>
        <button type="button" className="cx-lnk" onClick={() => setAll(!all)}>{all ? "One step at a time" : "Show all steps"}</button>
      </div>
      {!all && (
        <div className="cx-segs" style={{ gridTemplateColumns: `repeat(${steps.length},1fr)` }}>
          {steps.map((s, i) => (
            <button key={s.title} type="button" aria-label={`Step ${i + 1}: ${s.title}`} aria-current={i === step ? "step" : undefined} className={i === step ? "n" : stepDone(i) ? "d" : ""} onClick={() => go(i)} />
          ))}
        </div>
      )}
      <div className="cx-vp" onKeyDown={onKey} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <div className="cx-slides">
          {/* The other steps stay mounted (hidden), so what was typed or chosen in them is kept. */}
          {steps.map((s, i) => (
            <div key={s.title} className="cx-slide" role="group" aria-roledescription={all ? undefined : "slide"} aria-label={`${i + 1} of ${steps.length}`} hidden={!all && i !== step}>
              {all && <span className="cx-n">{i + 1}</span>}
              <h3>{s.title}</h3>
              {s.body}
            </div>
          ))}
        </div>
      </div>
      {error && <p className="msg err" role="alert">{error}</p>}
      <div className="cx-car-nav">
        {!all && step > 0 && <button type="button" className="btn gh" onClick={() => go(step - 1)}>Back</button>}
        {props.onCancel && <button type="button" className="cx-lnk" disabled={busy} onClick={props.onCancel}>Cancel</button>}
        <span className="cx-sp" />
        {atEnd && missing.length > 0 && !error && <span className="msg">Missing: {missing.map(([n]) => n).join(", ")}</span>}
        <button type="submit" className="btn" disabled={busy || (atEnd && props.canSubmit === false)}>
          {busy ? props.busyText : atEnd ? props.submitText : "Next"}
        </button>
      </div>
    </form>
  );
}

// Google Play on top of an App Store key: its figures are matched to the same apps (same bundle id, or the same
// last part of it), in the same dashboard.
function PlayAccess({ c, startOpen = false }: { c: PublicConnection; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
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
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await setPlayAccess({ id: c.id, serviceAccount, bucket: bucket.trim() });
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
        {note && <p className="msg" role="status">{note}</p>}
        <button type="button" className="btn gh sm" onClick={() => setOpen(true)} aria-expanded={false}>Add Google Play</button>
      </div>
    );
  }
  const missing = [!serviceAccount && ["service account key", 0], !bucket.trim() && ["Cloud Storage URI", 2]].filter(Boolean) as [string, number][];
  const steps: SetupStep[] = [
    {
      title: "Create a service account and its key",
      body: (
        <>
          <p>In Google Cloud, Service accounts, create a service account (no role needed) and open it. (1) Open the <strong>Keys</strong> tab, then <strong>Add key</strong> and (2) <strong>Create new key</strong>.</p>
          <Shot src={playGcpKey} w={1352} h={536} alt="A service account in Google Cloud: 1, the Keys tab; 2, Add key, Create new key." />
          <p>(1) Keep <strong>JSON</strong> and (2) click <strong>Create</strong>: the key file downloads.</p>
          <Shot src={playGcpJson} w={560} h={339} alt="Create private key: 1, JSON; 2, Create." />
          <p>In the same project, (1) <strong>Enable</strong> the Google Play Developer Reporting API, and the Google Play Android Developer API the same way.</p>
          <Shot src={playGcpApi} w={984} h={244} alt="The Google Play Developer Reporting API page: 1, Enable." />
          <p className="cx-exts">
            <a className="cx-ext" href={GCP_SA_URL} target="_blank" rel="noreferrer">Open Service accounts</a>
            <a className="cx-ext" href={GCP_API_URL} target="_blank" rel="noreferrer">Open the Reporting API</a>
          </p>
          <div className="form conn-form cx-fields">
            <label className="fld cx-full">
              <span>Service account key (.json)</span>
              <input type="file" accept=".json,application/json" onChange={(e) => onFile(e.target.files?.[0])} />
              {fileName && <span className="msg">{fileName}</span>}
            </label>
          </div>
        </>
      ),
    },
    {
      title: "Give it read access in Play Console",
      body: (
        <>
          <p>In Play Console, Users and permissions, click (1) <strong>Invite new users</strong>.</p>
          <a className="cx-ext" href={PLAY_CONSOLE_URL} target="_blank" rel="noreferrer">Open Play Console</a>
          <Shot src={playUsers} w={1352} h={350} alt="Users and permissions in Play Console: 1, Invite new users." />
          <p>(1) Enter the service account's email. It is in the key file (client_email), and in Google Cloud next to the service account.</p>
          <Shot src={playInvite} w={1352} h={450} alt="Invite user: 1, the email address." />
          <p>Under Give account-wide permissions, (2) click <strong>Give access</strong> next to Play apps, (3) tick <strong>View app information and download bulk reports</strong> and <strong>View financial data</strong>, then Apply. Both only read. Last, (4) click <strong>Invite user</strong>.</p>
          <Shot src={playAccess} w={1368} h={513} alt="Give account-wide permissions: 2, Give access next to Play apps; 4, Invite user." />
          <Shot src={playPerms} w={1440} h={526} alt="The account-wide permissions: 3, View app information and download bulk reports, and View financial data, then Apply." />
        </>
      ),
    },
    {
      title: "Copy the reports address",
      body: (
        <>
          <p>In Play Console, Download reports, Statistics, pick an app that has reports, (1) click <strong>Copy Cloud Storage URI</strong> and paste it here.</p>
          <Shot src={playUri} w={1352} h={350} alt="Download statistics reports: 1, Copy Cloud Storage URI." />
          <div className="form conn-form cx-fields">
            <label className="fld cx-full">
              Cloud Storage URI
              <input value={bucket} onChange={(e) => setBucket(e.target.value)} autoComplete="off" spellCheck={false} placeholder="gs://pubsite_prod_1234567890123456789/stats/" />
            </label>
          </div>
          <p className="fine">The key is checked with Google, then encrypted on this server and never shown again. Upsideboard reads installs, store listing visits, crashes, ratings, sales and reviews.</p>
        </>
      ),
    },
  ];
  return (
    <div className="conn-play">
      <StepCarousel
        label="Add Google Play"
        source="play"
        steps={steps}
        missing={missing}
        error={error}
        setError={setError}
        busy={busy}
        busyText="Checking with Google…"
        submitText="Test and add"
        onSubmit={submit}
        onCancel={() => setOpen(false)}
      />
    </div>
  );
}

// AdMob ad revenue: one click to Google's consent screen (read-only), then back here (see finishAdmob in Connections).
function AdmobAccess({ c, autoStart = false }: { c: PublicConnection; autoStart?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // From the dashboard's "Connect AdMob" (/connections?admob=connect), with one key: straight to Google.
  const started = useRef(false);
  useEffect(() => {
    if (autoStart && !c.admobAccount && !started.current) {
      started.current = true;
      void connect();
    }
  }, [autoStart]); // eslint-disable-line react-hooks/exhaustive-deps
  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await startAdmob({ id: c.id });
      window.location.assign(url);
    } catch (err) {
      setError(errMessage(err));
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm("Remove AdMob from this key? Upsideboard's access is withdrawn at Google and the AdMob figures are deleted from this server.")) return;
    setBusy(true);
    setError(null);
    try {
      await removeAdmobAccess({ id: c.id });
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="conn-play">
      {c.admobAccount ? (
        <p className="msg">Connected: ad revenue from {c.admobAccount}.</p>
      ) : (
        <p className="msg">Sign in with the Google account that has your AdMob account. Upsideboard only reads reports.</p>
      )}
      {error && <p className="msg err" role="alert">{error}</p>}
      {c.admobAccount ? (
        <button type="button" className="btn gh sm" disabled={busy} onClick={remove}>Remove AdMob</button>
      ) : (
        <button type="button" className="btn sm" disabled={busy} onClick={connect}>{busy ? "Opening Google…" : "Connect AdMob"}</button>
      )}
    </div>
  );
}

// Apple Ads, for keyword popularity. The server makes the key pair: only the public half is shown, to paste into
// Apple Ads; the ids Apple then gives are entered here. A key made elsewhere can be pasted instead.
function AdsAccess({ c, startOpen = false }: { c: PublicConnection; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen);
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
  const submit = act(async () => {
    const r = await setAdsAccess({ id: c.id, clientId: clientId.trim(), teamId: teamId.trim(), keyId: keyId.trim(), ...(own ? { privateKey } : {}) });
    setNote(`Apple Ads connected: ${r.account}. The terms to aim for appear in the dashboard within the hour.`);
    setPrivateKey("");
    setOpen(false);
  });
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
        {note && <p className="msg" role="status">{note}</p>}
        <button type="button" className="btn gh sm" onClick={() => setOpen(true)} aria-expanded={false}>Add Apple Ads</button>
        <p className="fine">Optional. Gives search popularity, the terms to aim for and related searches. No campaign needed.</p>
      </div>
    );
  }
  const missing = [
    own && !privateKey.trim() && ["private key", 3],
    !own && !c.adsPublicKey && ["key pair", 3],
    !clientId.trim() && ["Client ID", 4],
    !teamId.trim() && ["Team ID", 4],
    !keyId.trim() && ["Key ID", 4],
  ].filter(Boolean) as [string, number][];
  const steps: SetupStep[] = [
    // The API tab only appears for a user with an API role, and the account's admin can't give one to itself: the key is
    // made by a second Apple ID invited into the same account.
    {
      title: "Open Settings with your main account",
      body: (
        <>
          <p>Sign in to Apple Ads with the account that owns your campaigns. (1) Open the account menu at the top right, then (2) click <strong>Settings</strong> next to the account.</p>
          <a className="cx-ext" href={ADS_URL} target="_blank" rel="noreferrer">Open Apple Ads</a>
          <Shot src={adsMainSettings} w={956} h={480} alt="The Apple Ads account menu: 1, your name at the top right; 2, Settings next to the account." />
        </>
      ),
    },
    {
      title: "Invite a second Apple ID with an API role",
      body: (
        <>
          <p>(1) Open the <strong>User settings</strong> tab, then (2) under Manage users, click <strong>Add users</strong>.</p>
          <Shot src={adsAddUsers} w={1100} h={490} alt="Account settings: 1, the User settings tab; 2, the Add users button." />
          <p>In Invite the user: (1) enter a first name, a name and the email of a <strong>second Apple ID</strong>, not the one you are signed in with; (2) under User access and role, choose <strong>Read-only API account</strong>. That is all Upsideboard needs. API Account Manager also works, but it can change campaigns.</p>
          <Shot src={adsInvite} w={1600} h={933} alt="Invite the user: 1, first name, name and email; 2, the Read-only API account role." />
          <p className="msg">Why a second Apple ID: the API tab only appears for a user with an API role, and the account's admin can't give one to itself.</p>
        </>
      ),
    },
    {
      title: "Sign in with the second Apple ID",
      body: (
        <>
          <p>Open the invitation sent to the second email and accept it. Then sign out of Apple Ads and sign in with that second Apple ID: you see the same account, and (1) the account menu shows the second Apple ID.</p>
          <a className="cx-ext" href={ADS_URL} target="_blank" rel="noreferrer">Open Apple Ads</a>
          <Shot src={adsSecondId} w={1016} h={488} alt="The account menu, signed in with the second Apple ID: 1, its name and email." />
        </>
      ),
    },
    {
      title: "Paste the public key",
      body: (
        <>
          <p>Still signed in with the second Apple ID, open the account menu, <strong>Settings</strong>, tab <strong>API</strong>. Under Client credentials, (1) paste this key in <strong>Public key</strong>, then (2) click <strong>Save</strong>.</p>
          <Shot src={adsApiKey} w={1600} h={721} alt="The API tab, Client credentials: 1, the Public key field; 2, the Save button." />
          {!own &&
            (c.adsPublicKey ? (
              <div className="fld">
                <span>Public key</span>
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
          <label className="box">
            <input type="checkbox" checked={own} onChange={(e) => setOwn(e.target.checked)} /> I made the key pair myself
          </label>
          {own && (
            <div className="form conn-form cx-fields">
              <label className="fld cx-full">
                Private key (.pem)
                <textarea value={privateKey} onChange={(e) => setPrivateKey(e.target.value)} rows={5} autoComplete="off" spellCheck={false} placeholder="-----BEGIN EC PRIVATE KEY-----" />
              </label>
            </div>
          )}
        </>
      ),
    },
    {
      title: "Copy the three ids",
      body: (
        <>
          <p>Once saved, Apple shows a client ID, a team ID and a key ID under the public key. The client ID and the team ID both start with SEARCHADS. Copy all three here, then test the key.</p>
          <Shot src={adsApiIds} w={1600} h={721} alt="The API tab after saving: 1, the clientId, teamId and keyId." />
          <div className="form conn-form cx-fields">
            <label className="fld cx-full">
              Client ID
              <input value={clientId} onChange={(e) => setClientId(e.target.value)} autoComplete="off" spellCheck={false} placeholder="SEARCHADS.1a2b3c4d-…" />
            </label>
            <label className="fld">
              Team ID
              <input value={teamId} onChange={(e) => setTeamId(e.target.value)} autoComplete="off" spellCheck={false} placeholder="SEARCHADS.1a2b3c4d-…" />
            </label>
            <label className="fld">
              Key ID
              <input value={keyId} onChange={(e) => setKeyId(e.target.value)} autoComplete="off" spellCheck={false} placeholder="1a2b3c4d-…" />
            </label>
          </div>
          <p className="fine">The private key stays encrypted on this server and is never shown. Upsideboard only reads search popularity and keyword suggestions: it never creates or changes a campaign.</p>
        </>
      ),
    },
  ];
  return (
    <div className="conn-play">
      <StepCarousel
        label="Add Apple Ads"
        source="ads"
        steps={steps}
        missing={missing}
        error={error}
        setError={setError}
        busy={busy}
        busyText="Checking with Apple…"
        submitText="Test and add"
        onSubmit={submit}
        onCancel={() => setOpen(false)}
      />
    </div>
  );
}

// The key's own actions, out of the way: testing it and removing it are rare.
function KeyMenu({ c, busy, run }: { c: PublicConnection; busy: boolean; run: (name: string, fn: () => Promise<unknown>) => () => Promise<void> }) {
  const close = (e: { currentTarget: HTMLElement }) => e.currentTarget.closest("details")?.removeAttribute("open");
  return (
    <details className="cx-more">
      <summary aria-label={`More actions for ${c.label}`}>⋯</summary>
      <div className="cx-menu">
        <button type="button" disabled={busy} onClick={(e) => { close(e); void run("test", () => testConnection({ id: c.id }))(); }}>
          Test the key
        </button>
        <button
          type="button"
          className="danger"
          disabled={busy}
          onClick={(e) => {
            close(e);
            void run("delete", async () => {
              if (window.confirm(`Remove ${c.label}? Its key and the figures fetched with it are deleted from this server.`)) {
                await deleteConnection({ id: c.id });
              }
            })();
          }}
        >
          Remove this key…
        </button>
      </div>
    </details>
  );
}

function useRun() {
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
  return { busy, error, run };
}

const BADGE: Record<KeyState, [string, (c: PublicConnection, now: number) => string]> = {
  first: ["run", (c, now) => `First sync · ${Math.max(1, Math.round((now - syncStart(c)) / MIN))} min`],
  stuck: ["warn", () => "Taking longer than usual"],
  idle: ["warn", () => "Not synced yet"],
  ok: ["ok", (c) => `Synced ${fmtTime(c.lastSyncAt!)}`],
  resync: ["run", () => "Syncing"],
  error: ["bad", () => "Last sync failed"],
  broken: ["bad", () => "Key refused"],
};

// One card per App Store Connect key: where its sync is (three steps), what it means, one main action.
function KeyCard({ c, now, onAddKey }: { c: PublicConnection; now: number; onAddKey: () => void }) {
  const { busy, error, run } = useRun();
  const s = keyState(c, now);
  const playWarn = s === "ok" && !!c.lastError;
  const last = c.lastSyncAt ? fmtTime(c.lastSyncAt) : null;
  const sync = run("sync", async () => {
    markStarted(c.id);
    await syncConnection({ id: c.id });
  });
  const steps: [string, string, string][] = (() => {
    const checked: [string, string, string] = ["done", "Key checked", ""];
    switch (s) {
      case "first":
      case "stuck":
        return [checked, [s === "first" ? "now" : "warn", "Reading Apple reports", `started ${fmtTime(syncStart(c))}`], ["wait", "Dashboard ready", s === "first" ? `about ${fmtTime(syncStart(c) + 15 * MIN)}` : ""]];
      case "idle":
        return [checked, ["wait", "Reading Apple reports", ""], ["wait", "Dashboard ready", ""]];
      case "ok":
        return [checked, ["done", "Apple reports read", last!], ["done", "Dashboard ready", last!]];
      case "resync":
        return [checked, ["now", "Reading new reports", ""], ["done", "Dashboard", `figures from ${last}`]];
      case "error":
        return [checked, ["bad", "Reading Apple reports", "failed"], last ? ["done", "Dashboard", `figures from ${last}`] : ["wait", "Dashboard ready", ""]];
      case "broken":
        return [["bad", "Key refused", ""], ["wait", "Reading Apple reports", ""], last ? ["done", "Dashboard", `figures from ${last}`] : ["wait", "Dashboard ready", ""]];
    }
  })();
  const text = (() => {
    switch (s) {
      case "first":
        return "Reading up to six months of sales, downloads and page views. A first sync takes 5 to 15 minutes; you can close this page.";
      case "stuck":
        return "This sync is taking longer than usual: Apple may be slow, or the sync was cut by a server restart. Start it again; what was already read is kept.";
      case "idle":
        return "The key works, but no figures have been read yet. Start the first sync: it takes 5 to 15 minutes.";
      case "ok":
        return `Synced ${fmtTime(c.lastSyncAt!)}. Next automatic sync at ${fmtTime(nextScheduled(now))}.`;
      case "resync":
        return `Fetching what is new since ${last}. The dashboard keeps the last figures until this ends.`;
      case "error":
        return `The last sync failed${last ? `; the dashboard still shows the figures from ${last}` : ""}. It is tried again at ${fmtTime(nextScheduled(now, c.lastSyncAt ? 1 : 4))}, or now.`;
      case "broken":
        return `Apple refused this key${last ? `; the dashboard still shows the figures from ${last}` : ""}. It is tried again at ${fmtTime(nextScheduled(now))}, or now. In App Store Connect, Users and Access, Integrations, check the key is still active with the Admin role. If it was revoked, add a new Admin key and remove this one.`;
    }
  })();
  const primary = (() => {
    switch (s) {
      case "first":
        return <span className="msg">{SELF_HOSTED ? "The dashboard fills in by itself." : "We'll email you when it's done."}</span>;
      case "stuck":
      case "idle":
        return <button type="button" className="btn sm" disabled={!!busy} onClick={sync}>{busy === "sync" ? "Starting…" : s === "idle" ? "Start the first sync" : "Start the sync again"}</button>;
      case "ok":
        return (
          <>
            <a className="btn sm" href="/dashboard">Open the dashboard</a>
            <button type="button" className="cx-lnk" disabled={!!busy} onClick={sync}>Sync now</button>
          </>
        );
      case "resync":
        return <a className="btn gh sm" href="/dashboard">Open the dashboard</a>;
      case "error":
        return (
          <>
            <button type="button" className="btn sm" disabled={!!busy} onClick={sync}>{busy === "sync" ? "Starting…" : "Try again now"}</button>
            {last && <a className="cx-lnk" href="/dashboard">Open the dashboard</a>}
          </>
        );
      case "broken":
        return (
          <>
            <button type="button" className="btn sm" onClick={onAddKey}>Add a new key</button>
            <button type="button" className="cx-lnk" disabled={!!busy} onClick={sync}>{busy === "sync" ? "Starting…" : "Try again now"}</button>
          </>
        );
    }
  })();
  const [kind, label] = BADGE[s];
  return (
    <li className="cx-card">
      <div className="cx-card-h">
        <div>
          <div className="cx-ttl">
            <strong>{c.label}</strong>
            <span className={"cx-badge " + (playWarn ? "warn" : kind)}>{playWarn ? `Synced ${last} · Google Play issue` : label(c, now)}</span>
          </div>
          <p className="msg">Key {c.keyId} · vendor {c.vendorNumber}</p>
        </div>
        <KeyMenu c={c} busy={!!busy} run={run} />
      </div>
      <ol className="cx-track" aria-label="Sync steps">
        {steps.map(([k, b, t]) => (
          <li key={b} className={"cx-st " + k}>
            <b>{b}</b>
            {t}
          </li>
        ))}
      </ol>
      <div className="cx-card-b" aria-live="polite">
        <p>{text}</p>
        {(s === "error" || s === "broken") && c.lastError && <p className="msg err">{c.lastError}</p>}
        {playWarn && <p className="cx-warn">Google Play wasn't read this time: {c.lastError} The App Store figures are up to date.</p>}
        {(c.storeDenied?.length ?? 0) > 0 && (
          <p className="msg">This key's role can't read in-app events, custom product pages or product page tests, so the Store calendar stays empty. Add a key with the Admin role.</p>
        )}
        {error && <p className="msg err" role="alert">{error}</p>}
      </div>
      <div className="cx-card-a">{primary}</div>
    </li>
  );
}

// While no key has figures yet: the panel is about the first sync only, and gives something to do meanwhile.
function FirstSync({ c, now, rcDone, onRc }: { c: PublicConnection | null; now: number; rcDone: boolean; onRc: () => void }) {
  const { busy, error, run } = useRun();
  const s = c ? keyState(c, now) : "first";
  const stuck = s === "stuck";
  const mins = c ? Math.max(1, Math.round((now - syncStart(c)) / MIN)) : 1;
  return (
    <section aria-labelledby="first-h" className="cx-first">
      <div className={"cx-big" + (stuck ? " warn" : "")} aria-hidden="true">
        <svg viewBox="0 0 168 168"><circle className="t" cx="84" cy="84" r="76" /><circle className="a" cx="84" cy="84" r="76" strokeDasharray="120 360" /></svg>
        <div><b>{mins}<small> min</small></b><span>{stuck ? "longer than usual" : "of about 5 to 15"}</span></div>
      </div>
      <h2 id="first-h" className="hd">{stuck ? "This first sync is taking longer than usual" : "Reading your App Store reports"}</h2>
      <p className="lede-c">
        {stuck
          ? "Apple can be slow with large accounts, or the sync was cut by a server restart. Start it again: what was already read is kept."
          : `Up to six months of sales, downloads and page views. A first sync takes 5 to 15 minutes. You can close this page${SELF_HOSTED ? ": the dashboard fills in by itself." : ": we'll email you when the dashboard is ready."}`}
      </p>
      <ul className="cx-list">
        <li className="d"><i aria-hidden="true">✓</i>Key checked with Apple</li>
        <li className={stuck ? "w" : "n"}><i aria-hidden="true" />Reading Apple's reports{c ? `, started ${fmtTime(syncStart(c))}` : ""}</li>
        <li><i aria-hidden="true" />Dashboard ready{c && !stuck ? `, about ${fmtTime(syncStart(c) + 15 * MIN)}` : ""}</li>
      </ul>
      {error && <p className="msg err" role="alert">{error}</p>}
      {c && (
        <div className="cx-first-a">
          {stuck && (
            <button type="button" className="btn" disabled={!!busy} onClick={run("sync", async () => { markStarted(c.id); await syncConnection({ id: c.id }); })}>
              {busy === "sync" ? "Starting…" : "Start the sync again"}
            </button>
          )}
          <span className="msg">{c.label} · key {c.keyId}</span>
          <KeyMenu c={c} busy={!!busy} run={run} />
        </div>
      )}
      {!rcDone && (
        <div className="cx-meanwhile">
          <SourceIcon id="rc" size={30} />
          <div>
            <strong>Meanwhile: connect RevenueCat</strong>
            <p className="msg">Two minutes. Trials and purchases show up live, as they happen.</p>
          </div>
          <button type="button" className="btn gh sm" onClick={onRc}>Set it up</button>
        </div>
      )}
    </section>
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

// The four App Store Connect steps, each with its screenshot, in the step carousel.
function AddAscForm({ canSave, onAdded }: { canSave: boolean; onAdded?: () => void }) {
  const [issuerId, setIssuerId] = useState("");
  const [keyId, setKeyId] = useState("");
  const [vendorNumber, setVendorNumber] = useState("");
  const [privateKey, setPrivateKey] = useState("");
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setPrivateKey(await file.text());
    const m = /AuthKey_([A-Z0-9]{10})\.p8$/i.exec(file.name);
    if (m && !keyId) setKeyId(m[1]!.toUpperCase());
  };
  const missing = [
    !privateKey && ["key file", 2],
    !issuerId.trim() && ["Issuer ID", 2],
    !keyId.trim() && ["Key ID", 2],
    !vendorNumber.trim() && ["vendor number", 3],
  ].filter(Boolean) as [string, number][];

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await addAscConnection({ issuerId: issuerId.trim(), keyId: keyId.trim(), vendorNumber: vendorNumber.trim(), privateKey });
      setPrivateKey("");
      setFileName("");
      onAdded?.();
    } catch (err) {
      setError(errMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const steps: SetupStep[] = [
    {
      title: "Open the API keys page",
      body: (
        <>
          <p>In App Store Connect: Users and Access, Integrations, App Store Connect API, tab <strong>Team Keys</strong>. You need the Account Holder or an Admin to create a key.</p>
          <a className="cx-ext" href={ASC_KEYS_URL} target="_blank" rel="noreferrer">Open App Store Connect</a>
          <Shot src={ascKeysList} w={2000} h={793} alt="The Team Keys tab in App Store Connect, with the plus button next to Active circled." />
        </>
      ),
    },
    {
      title: "Create a key with the Admin role",
      body: (
        <>
          <p>Click the plus button, name the key Upsideboard, open Access and choose <strong>Admin</strong>. Then click Generate.</p>
          <p className="msg">Admin is the only key role Apple lets read everything the board shows. Sales and Reports gets sales and downloads, but not in-app events, custom product pages or product page tests, so the Store calendar stays empty. App Manager gets those, but not sales or app analytics.</p>
          <div className="shots">
            <Shot src={ascKeyGenerate} w={1392} h={702} alt="The Generate API Key window: a Name field, and the Access field circled." />
            <Shot src={ascKeyRole} w={404} h={452} alt="The list of roles, with Admin circled." />
          </div>
        </>
      ),
    },
    {
      title: "Download the key, copy two ids",
      body: (
        <>
          <p>Download the key from its row. Apple lets you download the .p8 file once only: keep a copy somewhere safe. Then copy the Issuer ID shown above the list and the key's Key ID.</p>
          <Shot src={ascKeyIds} w={2000} h={793} alt="The Team Keys tab with the Issuer ID and the Key ID column circled." />
          <div className="form conn-form cx-fields">
            <label className="fld cx-full">
              <span>Key file (AuthKey_….p8)</span>
              <input type="file" accept=".p8" onChange={(e) => onFile(e.target.files?.[0])} />
              {fileName && <span className="msg">{fileName}</span>}
            </label>
            <label className="fld">
              Issuer ID
              <input value={issuerId} onChange={(e) => setIssuerId(e.target.value)} autoComplete="off" spellCheck={false} placeholder="69a6de70-03db-47e3-e053-5b8c7c11a4d1" />
            </label>
            <label className="fld">
              Key ID
              <input value={keyId} onChange={(e) => setKeyId(e.target.value.toUpperCase())} autoComplete="off" spellCheck={false} placeholder="2X9R4HXF34" />
            </label>
          </div>
        </>
      ),
    },
    {
      title: "Copy your vendor number",
      body: (
        <>
          <p>Open Payments and Financial Reports: the vendor number is at the top left, under your name.</p>
          <a className="cx-ext" href={ASC_VENDOR_URL} target="_blank" rel="noreferrer">Open Payments and Financial Reports</a>
          <Shot src={ascVendor} w={1920} h={244} alt="Payments and Financial Reports, with the vendor number under the account name circled." />
          <div className="form conn-form cx-fields">
            <label className="fld cx-full">
              Vendor number
              <input value={vendorNumber} onChange={(e) => setVendorNumber(e.target.value)} inputMode="numeric" autoComplete="off" placeholder="89012345" />
            </label>
          </div>
          <p className="fine">
            {SELF_HOSTED
              ? "The key is checked with Apple, then encrypted and kept on this server. It is never shown again."
              : "The key is checked with Apple, then encrypted on our server. It is never shown again, and you can remove it at any time."}{" "}
            Apple keys can't be made read-only. Upsideboard only reads; the one thing it asks Apple to create is the Analytics report request for each app that has none yet (Admin keys only), so Apple starts making impressions, page views and sessions reports. It never changes your apps, prices or listings.
          </p>
        </>
      ),
    },
  ];

  return (
    <StepCarousel
      label="Connect App Store Connect"
      source="asc"
      steps={steps}
      missing={missing}
      error={error}
      setError={setError}
      busy={busy}
      busyText="Testing the key with Apple…"
      submitText="Test and connect"
      canSubmit={canSave}
      onSubmit={submit}
    />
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

type Source = "asc" | "rc" | "ads" | "play" | "admob";
const SOURCES: { id: Source; name: string; what: string }[] = [
  { id: "asc", name: "App Store Connect", what: "Downloads, revenue, page views, 5 min" },
  { id: "rc", name: "RevenueCat", what: "Live purchases, 2 min" },
  { id: "ads", name: "Apple Ads", what: "Keyword popularity, 5 min" },
  { id: "play", name: "Google Play", what: "Android figures, 10 min" },
  { id: "admob", name: "AdMob", what: "Ad revenue, 1 min" },
];
const isSource = (v: string): v is Source => SOURCES.some((x) => x.id === v);

// How far the account is: one arc per source connected, and a faint one for a source whose first sync is running.
function Ring({ done, of, part = 0 }: { done: number; of: number; part?: number }) {
  const r = 27, len = 2 * Math.PI * r;
  return (
    <svg className="prog" width="64" height="64" viewBox="0 0 64 64" aria-hidden="true">
      <circle className="track" cx="32" cy="32" r={r} />
      {part > 0 && <circle className="part" cx="32" cy="32" r={r} strokeDasharray={`${(len * (done + part)) / of} ${len}`} transform="rotate(-90 32 32)" />}
      {done > 0 && <circle className="arc" cx="32" cy="32" r={r} strokeDasharray={`${(len * done) / of} ${len}`} transform="rotate(-90 32 32)" />}
    </svg>
  );
}

// Google Play and Apple Ads are added to an App Store key: one block per key.
function PerKey({ list, ready, render, onAsc }: { list: PublicConnection[]; ready: boolean; render: (c: PublicConnection) => ReactNode; onAsc: () => void }) {
  if (!ready) return null;
  if (!list.length) {
    return (
      <p className="msg">
        Connect App Store Connect first: this source is added to an App Store key.{" "}
        <button type="button" className="btn gh sm" onClick={onAsc}>Connect App Store Connect</button>
      </p>
    );
  }
  return (
    <ul className="conns">
      {list.map((c) => (
        <li key={c.id} className="conn">
          {list.length > 1 && <strong>{c.label}</strong>}
          {render(c)}
        </li>
      ))}
    </ul>
  );
}

export const ConnectionsPage = signedIn(Connections);

function Connections(_: { user: User }) {
  const syncing = (data?: { connections: PublicConnection[] }) => data?.connections.some((c) => c.status === "syncing");
  // Poll while a sync runs. react-query passes the data (v4) or the query (v5): accept both.
  const conns = useQuery(getConnections, undefined, {
    refetchInterval: (arg: unknown) => {
      const a = arg as { state?: { data?: { connections: PublicConnection[] } } } | { connections: PublicConnection[] } | undefined;
      const data = a && "state" in a ? a.state?.data : (a as { connections: PublicConnection[] } | undefined);
      return syncing(data) ? 5000 : false;
    },
  });
  // No retries: the landing source waits on this query, and a failing one would move the panel seconds later.
  const hook = useQuery(getLiveHook, undefined, { retry: false });
  const list = conns.data?.connections ?? [];
  const [addKey, setAddKey] = useState(false);
  // Keys expected once a key was just added: until the list has it, the first-sync screen shows (not the form again).
  const [expect, setExpect] = useState(0);
  // A clock for the minutes shown on a running sync.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => trackStarts(list), [list]);
  const states = list.map((c) => keyState(c, now));
  const worst = RANK.find((s) => states.includes(s)) ?? null;
  const justAdded = expect > list.length;
  useEffect(() => {
    if (expect && list.length >= expect) setExpect(0);
  }, [expect, list.length]);
  // No key has figures yet and one is on its first sync (or was just added): the panel is the first-sync screen.
  const waiting = !list.some((c) => c.lastSyncAt) && (justAdded || states.some(firstRun));

  const done: Record<Source, boolean> = {
    // Connected once it has synced (a later failed run is shown on the key, not as "not connected"), never before.
    asc: list.some((c) => !!c.lastSyncAt),
    rc: !!hook.data?.lastEventAt,
    ads: list.some((c) => !!c.adsAccount),
    play: list.some((c) => !!c.playBucket),
    admob: list.some((c) => !!c.admobAccount),
  };
  // AdMob only where this install has an OAuth client for it.
  const srcs = SOURCES.filter((x) => x.id !== "admob" || !!conns.data?.admobReady);
  const count = srcs.filter((x) => done[x.id]).length;
  // The source shown: the one in the address (#revenuecat style ids), else the first not connected, chosen once the
  // data is in so the panel does not move under the reader when a sync finishes.
  const [pick, setPick] = useState<Source | null>(() => {
    const h = typeof window === "undefined" ? "" : window.location.hash.slice(1).replace(/-\d+$/, "");
    return isSource(h) ? h : null;
  });
  // Back from Google's AdMob consent screen (/connections?code=...&state=...): the code goes to the server for this user,
  // then the address is cleaned so a reload doesn't send it again.
  const [admobNote, setAdmobNote] = useState<{ ok: boolean; text: string } | null>(null);
  const admobSent = useRef(false);
  useEffect(() => {
    if (admobSent.current || typeof window === "undefined") return;
    const q = new URLSearchParams(window.location.search);
    const code = q.get("code"), state = q.get("state"), err = q.get("error");
    if (!state || (!code && !err)) return;
    admobSent.current = true;
    window.history.replaceState(null, "", "/connections#admob");
    setPick("admob");
    if (err || !code) {
      setAdmobNote({ ok: false, text: "AdMob wasn't connected: access wasn't given on Google's screen." });
      return;
    }
    setAdmobNote({ ok: true, text: "Connecting AdMob…" });
    finishAdmob({ code, state })
      .then((r) => setAdmobNote({ ok: true, text: `AdMob connected (${r.account}). The ad revenue appears in the dashboard after this sync.` }))
      .catch((e) => setAdmobNote({ ok: false, text: errMessage(e) }));
  }, []);
  const loaded = !!conns.data && !hook.isLoading;
  // Everything on the page is shown in one go, once the keys, the webhook and (with a key) the downloads are in:
  // no row, count or check popping in on its own.
  // Latched: once shown, the page stays shown (adding the first key refetches the keys
  // query, and the form must not unmount under its "Key saved" note). A failed keys query shows the page too.
  // Two queries in parallel (the database is far from the server: about 1.5 s each); the downloads total was a third,
  // run after the keys, and kept the page waiting 3 s more for one line: the dashboard shows it.
  const readyNow = loaded || conns.isError;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (readyNow) setShown(true);
  }, [readyNow]);
  const ready = shown || readyNow;
  useEffect(() => {
    if (loaded && !pick) setPick(srcs.find((x) => !done[x.id])?.id ?? "asc");
  }, [loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = pick ?? "asc";
  // Sent here by the dashboard to connect AdMob: read once, then the address is cleaned.
  const [admobGo] = useState(() => {
    if (typeof window === "undefined" || new URLSearchParams(window.location.search).get("admob") !== "connect") return false;
    window.history.replaceState(null, "", "/connections#admob");
    return true;
  });
  useEffect(() => {
    if (admobGo) setPick("admob");
  }, [admobGo]);
  const choose = (id: Source) => {
    setPick(id);
    window.history.replaceState(null, "", `#${id}`);
  };
  // The left list's line and mark for App Store Connect: the worst state across the keys.
  const lastSync = list.reduce<number>((m, c) => Math.max(m, c.lastSyncAt ? new Date(c.lastSyncAt).getTime() : 0), 0);
  const playIssue = list.some((c, i) => states[i] === "ok" && !!c.lastError);
  const [ascLine, ascMark] = ((): [string, string] => {
    if (justAdded) return ["First sync starting", "run"];
    if (!worst) return [SOURCES[0]!.what, ""];
    const first = list.find((c, i) => states[i] === "first");
    switch (worst) {
      case "broken":
        return [`Key refused · next try ${fmtTime(nextScheduled(now))}`, "bad"];
      case "error":
        return [lastSync ? `Last sync failed · figures from ${fmtTime(lastSync)}` : "First sync failed", "bad"];
      case "stuck":
        return ["Sync taking longer than usual", "warn"];
      case "first":
        return [`First sync · about ${Math.max(1, Math.round((syncStart(first!) + 15 * MIN - now) / MIN))} min left`, "run"];
      case "idle":
        return ["Not synced yet", "warn"];
      case "resync":
        return [`Syncing · last ${fmtTime(lastSync)}`, "run"];
      default:
        return playIssue ? [`Synced ${fmtTime(lastSync)} · Google Play issue`, "warn"] : [`Synced ${fmtTime(lastSync)}`, "ok"];
    }
  })();

  return (
    <main id="main" className="page wide guide-page">
      <Seo title="Connections | Upsideboard" description="Connect your App Store Connect account." path="/connections" noindex />
      {/* No site header here (App.tsx): the logo leads home, the dashboard link is always there. */}
      <div className="cx-top">
        <Logo />
        <div className="cx-top-r">
          {ready && list.length > 0 && <a className="cx-back" href="/dashboard">Open the dashboard</a>}
          <ThemeToggle />
        </div>
      </div>
      <div className="guide">
        <div className="guide-nav">
          <h1 className="hd">Connections</h1>
          <div className="ring-row">
            <Ring done={ready ? count : 0} of={srcs.length} part={ready && !done.asc && (justAdded || states.some(firstRun)) ? 1 : 0} />
            <div>
              <p className="ring-n">{ready ? `${count} of ${srcs.length} connected` : "\u00a0"}</p>
              <p className="msg">{ready && !done.asc && (justAdded || states.some(firstRun)) ? "App Store Connect is finishing its first sync." : "App Store Connect first: it fills the dashboard. The others add views."}</p>
            </div>
          </div>
          <div className="srcs" role="group" aria-label="Sources">
            {srcs.map((x) => (
              <button key={x.id} type="button" className="src" aria-pressed={cur === x.id} aria-controls="guide-panel" onClick={() => choose(x.id)}>
                {(() => {
                  // App Store Connect's mark follows its keys' state; the others are connected or not.
                  const mark = !ready ? "" : x.id === "asc" ? ascMark : done[x.id] ? "ok" : "";
                  return <span className={"chk" + (mark ? ` ${mark}` : "")} aria-hidden="true">{mark === "ok" ? "✓" : mark === "bad" || mark === "warn" ? "!" : ""}</span>;
                })()}
                <SourceIcon id={x.id} size={30} />
                <span className="src-t">
                  <b>{x.name}</b>
                  <small className={x.id === "asc" && ready ? ascMark : undefined}>{x.id === "asc" && ready ? ascLine : x.what}</small>
                </span>
                {ready && <span className="vh">{done[x.id] ? ", connected" : ", not connected"}</span>}
              </button>
            ))}
          </div>
          {/* A plain link: the dashboard boots its own scripts on a full page load. */}
          <p className="msg"><a href="/dashboard#settings">Settings</a></p>
        </div>

        <div className={"guide-panel" + (ready ? " in" : "")} id="guide-panel" aria-busy={!ready}>
          {!ready && (
            <div className="panel-wait" role="status">
              <i aria-hidden="true" /><i aria-hidden="true" /><i aria-hidden="true" />
              <span className="vh">Loading your connections</span>
            </div>
          )}
          {ready && cur === "asc" && waiting && (
            <FirstSync c={list.find((c, i) => firstRun(states[i]!)) ?? null} now={now} rcDone={done.rc} onRc={() => choose("rc")} />
          )}
          {ready && cur === "asc" && !waiting && (
            <section aria-labelledby="add-h">
              <h2 id="add-h" className="hd">{list.length ? "App Store Connect" : "Connect App Store Connect"}</h2>
              {conns.isError && <p className="msg err" role="alert">Your keys could not be loaded. Reload the page to try again.</p>}
              {conns.data && !conns.data.canSave && (
                <p className="msg err" role="alert">
                  This install can't store keys yet. Its admin must add ENCRYPTION_KEY to the server's settings (generate it with <code>openssl rand -base64 32</code>) and restart it.
                </p>
              )}
              {list.length > 0 && (
                <ul className="cx-cards">
                  {list.map((c) => <KeyCard key={c.id} c={c} now={now} onAddKey={() => setAddKey(true)} />)}
                </ul>
              )}
              {list.length === 0 && <p>Four steps, about five minutes. You need the Account Holder or an Admin.</p>}
              {list.length > 0 && !addKey && (
                <button type="button" className="cx-add" onClick={() => setAddKey(true)}>Add another App Store Connect account</button>
              )}
              {list.length > 0 && addKey && <h3 className="hd">Add another App Store Connect key</h3>}
              {(list.length === 0 || addKey) && (
                <AddAscForm
                  canSave={conns.data?.canSave ?? false}
                  onAdded={() => {
                    setExpect(list.length + 1);
                    setAddKey(false);
                  }}
                />
              )}
            </section>
          )}
          {/* Also without a key, so a webhook made earlier can still be seen and removed. */}
          {ready && cur === "rc" && conns.data && <RevenueCatHook />}
          {ready && cur === "ads" && (
            <section aria-labelledby="ads-h">
              <h2 id="ads-h" className="hd">Apple Ads</h2>
              <p>Search popularity of the terms around your apps, and the related searches to aim for. A read-only API user: no campaign needed.</p>
              <PerKey list={list} ready={!!conns.data} onAsc={() => choose("asc")} render={(c) => <AdsAccess c={c} startOpen={!c.adsAccount} />} />
            </section>
          )}
          {ready && cur === "play" && (
            <section aria-labelledby="play-h">
              <h2 id="play-h" className="hd">Google Play</h2>
              <p>Installs, store visits, crashes, ratings and reviews for the Android versions, next to iOS in the same dashboard.</p>
              <PerKey list={list} ready={!!conns.data} onAsc={() => choose("asc")} render={(c) => <PlayAccess c={c} startOpen={!c.playBucket} />} />
            </section>
          )}
          {ready && cur === "admob" && (
            <section aria-labelledby="admob-h">
              <h2 id="admob-h" className="hd">AdMob</h2>
              <p>Ad revenue per app, day and country, next to your store revenue. One click: sign in with Google and allow read-only access.</p>
              {admobNote && <p className={"msg" + (admobNote.ok ? "" : " err")} role={admobNote.ok ? "status" : "alert"}>{admobNote.text}</p>}
              {conns.data?.admobReady ? (
                <PerKey list={list} ready={!!conns.data} onAsc={() => choose("asc")} render={(c) => <AdmobAccess c={c} autoStart={admobGo && list.length === 1} />} />
              ) : (
                <p className="msg">AdMob isn't set up on this install: its admin adds ADMOB_CLIENT_ID and ADMOB_CLIENT_SECRET (see SELF_HOSTING.md).</p>
              )}
            </section>
          )}
          <div className="guide-bar" role="progressbar" aria-label="Sources connected" aria-valuemin={0} aria-valuemax={srcs.length} aria-valuenow={ready ? count : 0}>
            <i style={{ width: `${((ready ? count : 0) / srcs.length) * 100}%` }} />
          </div>
        </div>
      </div>
    </main>
  );
}
