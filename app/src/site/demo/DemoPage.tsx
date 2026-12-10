import { useEffect, useMemo, useState } from "react";
import { Mark } from "../Logo";
import { Seo } from "../Seo";
import { SELF_HOSTED } from "../edition";
import { CopyButton } from "../CopyButton";
import { STEPS, findLeaks, leakPrompt, pct, rate } from "../tools/aso";
import { DEMO_APPS, dailyRevenue, delta, funnelRows, money, num, sum, type DemoApp } from "./data";

const VIEWS = [
  { id: "overview", label: "Overview" },
  { id: "upsides", label: "Upsides" },
  { id: "funnel", label: "Funnel" },
  { id: "keywords", label: "Keywords" },
  { id: "connections", label: "Connections" },
] as const;
type View = (typeof VIEWS)[number]["id"];

function Icon({ app, size = 28 }: { app: DemoApp; size?: number }) {
  return (
    <span className="dicon" style={{ ["--h" as string]: app.hue, width: size, height: size }} aria-hidden="true">
      {app.name[0]}
    </span>
  );
}

function Delta({ v }: { v: number | null }) {
  if (v === null) return <span className="lab">none</span>;
  const cls = v > 0.005 ? "ok" : v < -0.005 ? "bad" : "";
  return <span className={"dl " + cls}>{v > 0 ? "+" : ""}{(v * 100).toFixed(0)}%</span>;
}

function LineChart({ series, label }: { series: number[]; label: string }) {
  const w = 640, h = 180, p = 8;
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

function Spark({ series }: { series: number[] }) {
  const w = 96, h = 28;
  const max = Math.max(...series, 1);
  const d = series.map((v, i) => (i ? "L" : "M") + ((i * w) / (series.length - 1)).toFixed(1) + " " + (h - 2 - (v / max) * (h - 4)).toFixed(1)).join(" ");
  return <svg className="spark" viewBox={`0 0 ${w} ${h}`} aria-hidden="true"><path d={d} /></svg>;
}

export function DemoPage() {
  const [view, setView] = useState<View>("overview");
  const [menu, setMenu] = useState(false);
  const [pick, setPick] = useState(0);

  useEffect(() => {
    const read = () => {
      const h = window.location.hash.slice(1) as View;
      if (VIEWS.some((v) => v.id === h)) setView(h);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);

  const series = useMemo(() => DEMO_APPS.map((a) => dailyRevenue(a)), []);
  const total = useMemo(() => series[0].map((_, i) => sum(series.map((s) => s[i]))), [series]);
  const leaks = useMemo(() => {
    const all = findLeaks(funnelRows(DEMO_APPS));
    const seen = new Set<string>();
    return all.filter((l) => (seen.has(l.app) ? false : (seen.add(l.app), true)));
  }, []);
  const rev = sum(DEMO_APPS.map((a) => a.revenue));
  const prev = sum(DEMO_APPS.map((a) => a.prevRevenue));
  const dl = sum(DEMO_APPS.map((a) => a.downloads));
  const trials = sum(DEMO_APPS.map((a) => a.trials));
  const paid = sum(DEMO_APPS.map((a) => a.paid));
  const cur = VIEWS.find((v) => v.id === view)!;

  return (
    <div className="dshell">
      <Seo
        title="Upsideboard demo: the dashboard with seven made-up apps"
        description="Click through the Upsideboard dashboard with seven made-up apps and made-up figures: overview, ranked upsides with prompts, funnel, keywords and connections."
        path="/demo/"
        noindex
      />
      <div className="dbanner" role="note">
        <span><strong>Demo.</strong> Seven made-up apps, made-up figures. Nothing here is real data.</span>
        {SELF_HOSTED ? <a href="/login">Log in</a> : <a href="/#join">Join the waitlist</a>}
      </div>
      <div className="dbody">
        <aside className={"dside" + (menu ? " open" : "")} aria-label="Dashboard">
          <a href="/" className="logo dlogo" aria-label="Upsideboard home"><Mark /><span>upsideboard</span></a>
          <span className="lab dstudio">Sample studio, 7 apps</span>
          <nav className="dnav" aria-label="Views">
            {VIEWS.map((v) => (
              <a key={v.id} href={`#${v.id}`} aria-current={view === v.id ? "page" : undefined} onClick={() => { setView(v.id); setMenu(false); }}>
                {v.label}
                {v.id === "upsides" && <span className="dcount">{leaks.length}</span>}
              </a>
            ))}
          </nav>
          <div className="dsync lab">
            <span>App Store Connect: synced</span>
            <span>RevenueCat: live</span>
            <span className="warnt">Google Play: 1 app waiting</span>
          </div>
        </aside>
        <main className="dmain" id="main">
          <header className="dbar">
            <button type="button" className="chip dmenu" aria-expanded={menu} onClick={() => setMenu(!menu)}>Menu</button>
            <div className="stack">
              <h1 className="hd">{cur.label}</h1>
              <span className="lab">Last 30 days against the 30 before. Sample data</span>
            </div>
          </header>

          {view === "overview" && (
            <div className="dgrid">
              <div className="kpis">
                <div className="kpi"><span className="lab">Revenue</span><span className="kv hd">{money(rev)}</span><Delta v={delta(rev, prev)} /></div>
                <div className="kpi"><span className="lab">Downloads</span><span className="kv hd">{num(dl)}</span><span className="lab">7 apps</span></div>
                <div className="kpi"><span className="lab">Trials started</span><span className="kv hd">{num(trials)}</span><span className="lab">{pct(rate(dl, trials))} of downloads</span></div>
                <div className="kpi"><span className="lab">New paid</span><span className="kv hd">{num(paid)}</span><span className="lab">{pct(rate(trials, paid))} of trials</span></div>
              </div>
              <section className="pn dpn">
                <div className="dph"><h2 className="hd">Revenue per day</h2><span className="lab">All apps, after store fees</span></div>
                <LineChart series={total} label="Revenue per day for all seven sample apps over 30 days" />
              </section>
              <section className="pn dpn">
                <div className="dph"><h2 className="hd">Look at these first</h2><a href="#upsides" onClick={() => setView("upsides")} className="lab">All upsides</a></div>
                <ol className="rank">
                  {leaks.slice(0, 3).map((l, i) => {
                    const app = DEMO_APPS.find((a) => a.name === l.app)!;
                    return (
                      <li key={l.app}>
                        <span className={"pill " + (i < 2 ? "bad" : "warn")}>{i < 2 ? "High" : "Medium"}</span>
                        <Icon app={app} />
                        <span>{l.app}: {l.label.toLowerCase()} {pct(l.rate)}, your other apps {pct(l.others)}. About {num(l.lost)} people a month.</span>
                      </li>
                    );
                  })}
                </ol>
              </section>
              <section className="pn dpn">
                <div className="dph"><h2 className="hd">All apps</h2></div>
                <div className="tbl-wrap">
                  <table className="tbl">
                    <thead><tr><th>App</th><th>Model</th><th className="r">Downloads</th><th className="r">Revenue</th><th className="r">Change</th><th>30 days</th><th className="r">Rating</th></tr></thead>
                    <tbody>
                      {DEMO_APPS.map((a, i) => (
                        <tr key={a.key}>
                          <td><span className="dapp"><Icon app={a} />{a.name}<span className="lab">{a.cat}</span></span></td>
                          <td>{a.model}</td>
                          <td className="r">{num(a.downloads)}</td>
                          <td className="r">{money(a.revenue)}</td>
                          <td className="r"><Delta v={delta(a.revenue, a.prevRevenue)} /></td>
                          <td>{a.revenue > 0 ? <Spark series={series[i]} /> : <span className="lab">free</span>}</td>
                          <td className="r">{a.rating.toFixed(1)} <span className="lab">({num(a.ratings)})</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          )}

          {view === "upsides" && (
            <div className="dgrid">
              <p className="lab">Each app's leakiest step against the median of your other apps, ranked by people lost a month.</p>
              <div className="dsplit">
                <ol className="pn dpn dlist">
                  {leaks.map((l, i) => {
                    const app = DEMO_APPS.find((a) => a.name === l.app)!;
                    return (
                      <li key={l.app}>
                        <button type="button" className="rowbtn" aria-pressed={pick === i} onClick={() => setPick(i)}>
                          <Icon app={app} />
                          <span className="stack"><span className="nm">{l.app}</span><span className="lab">{l.label}, about {num(l.lost)} people</span></span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
                {leaks[pick] && (
                  <section className="pn dpn detail-d" aria-live="polite">
                    <span className="lab acc">{leaks[pick].app}, the upside</span>
                    <strong className="hd detail-gap">{leaks[pick].label}: {pct(leaks[pick].rate)}</strong>
                    <p>Your other apps get {pct(leaks[pick].others)} at this step. Closing the gap means about {num(leaks[pick].lost)} more people a month moving on to the next step.</p>
                    <span className="lab">Prompt for your coding agent</span>
                    <pre className="code">{leakPrompt(leaks[pick])}</pre>
                    <div><CopyButton text={leakPrompt(leaks[pick])} label="Copy prompt" /></div>
                  </section>
                )}
              </div>
            </div>
          )}

          {view === "funnel" && (
            <section className="pn dpn">
              <div className="dph"><h2 className="hd">From impression to payment</h2><span className="lab">The weakest step of each app is lit</span></div>
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead><tr><th>App</th><th className="r">Impressions</th>{STEPS.map((s) => (<th key={s.key} className="r">{s.label}</th>))}</tr></thead>
                  <tbody>
                    {DEMO_APPS.map((a) => {
                      const leak = leaks.find((l) => l.app === a.name);
                      return (
                        <tr key={a.key}>
                          <td><span className="dapp"><Icon app={a} />{a.name}</span></td>
                          <td className="r">{num(a.impressions)}</td>
                          {STEPS.map((s) => (
                            <td key={s.key} className={"r" + (leak?.step === s.key ? " litc" : "")}>{pct(rate(a[s.from], a[s.to]))}</td>
                          ))}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {view === "keywords" && (
            <section className="pn dpn">
              <div className="dph"><h2 className="hd">Tracked positions</h2><span className="lab">US store, checked daily</span></div>
              <div className="tbl-wrap">
                <table className="tbl">
                  <thead><tr><th>Keyword</th><th>App</th><th className="r">Position</th><th className="r">7 days ago</th><th className="r">Move</th></tr></thead>
                  <tbody>
                    {DEMO_APPS.flatMap((a) => a.keywords.map((k) => ({ a, k }))).map(({ a, k }) => {
                      const mv = k.prev - k.rank;
                      return (
                        <tr key={a.key + k.term}>
                          <td>{k.term}</td>
                          <td><span className="dapp"><Icon app={a} size={22} />{a.name}</span></td>
                          <td className="r">{k.rank}</td>
                          <td className="r">{k.prev}</td>
                          <td className="r"><span className={"dl " + (mv > 0 ? "ok" : mv < 0 ? "bad" : "")}>{mv > 0 ? "up " + mv : mv < 0 ? "down " + -mv : "same"}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {view === "connections" && (
            <div className="dgrid">
              <div className="keys">
                <div className="pn key"><div className="key-top"><strong className="hd">App Store Connect</strong><span className="pill ok">Connected</span></div><span>API key, Sales role. 7 apps found. Sales through yesterday, analytics through the day before.</span></div>
                <div className="pn key"><div className="key-top"><strong className="hd">RevenueCat</strong><span className="pill ok">Connected</span></div><span>Secret key, read only. 5 projects matched to their apps.</span></div>
                <div className="pn key"><div className="key-top"><strong className="hd">Google Play</strong><span className="pill warn">Waiting</span></div><span>Service account added, view-only. Waiting for access to 1 app.</span></div>
              </div>
              <p className="lab">In the demo nothing connects. In Upsideboard each key is read-only, encrypted at rest and never shown again.</p>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
