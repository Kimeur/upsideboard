import { useState } from "react";
import { CopyButton } from "../CopyButton";
import { ToolLayout } from "./ToolLayout";
import { STEPS, findLeaks, leakPrompt, pct, rate, type FunnelRow } from "./aso";

const PATH = "/tools/funnel-leak-finder/";
const FIELDS: [keyof Omit<FunnelRow, "name" | "hasTrial">, string][] = [
  ["impressions", "Impressions"], ["pageViews", "Page views"], ["downloads", "Downloads"], ["trials", "Trials"], ["paid", "Paid"],
];
const empty = (): FunnelRow => ({ name: "", impressions: 0, pageViews: 0, downloads: 0, trials: 0, paid: 0, hasTrial: true });
// Made-up figures for three made-up apps, only to show how the tool reads.
const EXAMPLE: FunnelRow[] = [
  { name: "Hushcove", impressions: 42000, pageViews: 3400, downloads: 1500, trials: 210, paid: 70, hasTrial: true },
  { name: "Moodfern", impressions: 18000, pageViews: 610, downloads: 280, trials: 40, paid: 13, hasTrial: true },
  { name: "Pantrova", impressions: 9000, pageViews: 720, downloads: 330, trials: 9, paid: 3, hasTrial: true },
];

const FAQ = [
  { q: "Where do I find these numbers?", a: "Impressions, product page views and downloads (first-time downloads) are in App Store Connect, App Analytics, for the same period. Trials and paid conversions are in RevenueCat, or App Store Connect, Subscriptions. Use the same 30 days for every app." },
  { q: "What does the tool compare against?", a: "Your own other apps. For each step it takes the median rate of your other apps and counts how many people the gap costs. It uses no outside benchmarks, so it needs at least two apps. Untick “Free trial” for an app without one (free, or paid up front): it is left out of the trial and paid steps." },
  { q: "Why rank by people lost and not by rate?", a: "A weak rate on a step few people reach costs little. Counting the people lost puts the fix that moves the most users first." },
  { q: "What is the prompt for?", a: "Paste it into Claude Code, Cursor or Codex in the app's project. It names the app, the step, the numbers and what to change, and the events to log so you can check it worked. Replace the stack placeholder with yours." },
  { q: "Is my data saved?", a: "No. Everything runs in your browser and nothing is sent anywhere." },
];

export function FunnelPage() {
  const [rows, setRows] = useState<FunnelRow[]>([empty(), empty()]);
  const [isExample, setIsExample] = useState(false);
  const set = (i: number, k: keyof FunnelRow, v: string | boolean) => {
    setIsExample(false);
    setRows((rs) => rs.map((r, j) => (j !== i ? r : { ...r, [k]: typeof v === "boolean" || k === "name" ? v : Math.max(0, Math.floor(Number(v) || 0)) })));
  };
  const filled = rows.filter((r) => r.impressions > 0 || r.downloads > 0);
  const leaks = filled.length >= 2 ? findLeaks(filled) : [];

  return (
    <ToolLayout
      path={PATH}
      title="App funnel leak finder"
      metaTitle="App funnel leak finder: which step loses the most users | Upsideboard"
      description="Free tool for developers with more than one app: enter impressions, page views, downloads, trials and paid for each app, see which funnel step leaks most against your other apps, and get a prompt for your coding agent."
      intro="Enter the same 30 days for each of your apps. The finder compares every step with your other apps, ranks the leaks by people lost and writes the prompt for the first fix."
      faq={FAQ}
    >
      <div className="pn tool-pn stack gap18">
        <div className="fld-row">
          <strong className="hd tool-h">Your apps, same 30 days</strong>
          <button type="button" className="chip" onClick={() => { setRows(EXAMPLE.map((r) => ({ ...r }))); setIsExample(true); }}>Load a made-up example</button>
        </div>
        {isExample && <p className="lab acc">Example: three made-up apps with made-up figures.</p>}
        <div className="tbl-wrap">
          <table className="tbl inputs">
            <thead><tr><th>App</th>{FIELDS.map(([, l]) => (<th key={l}>{l}</th>))}<th>Free trial</th><th><span className="vh">Remove</span></th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td><input aria-label={`App ${i + 1} name`} value={r.name} placeholder={`App ${i + 1}`} maxLength={40} onChange={(e) => set(i, "name", e.target.value)} /></td>
                  {FIELDS.map(([k, l]) => (
                    <td key={k}><input aria-label={`${r.name || `App ${i + 1}`} ${l}`} type="number" inputMode="numeric" min={0} value={r[k] || ""} onChange={(e) => set(i, k, e.target.value)} /></td>
                  ))}
                  <td><label className="box"><input type="checkbox" checked={r.hasTrial} onChange={(e) => set(i, "hasTrial", e.target.checked)} /><span className="vh">{r.name || `App ${i + 1}`} offers a free trial</span></label></td>
                  <td>{rows.length > 2 && (<button type="button" className="chip" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>Remove</button>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length < 12 && (<div><button type="button" className="chip" onClick={() => setRows((rs) => [...rs, empty()])}>Add an app</button></div>)}
      </div>

      {filled.length >= 1 && (
        <div className="pn tool-pn stack gap18 tool-out" aria-live="polite">
          <strong className="hd tool-h">Step by step</strong>
          <div className="tbl-wrap">
            <table className="tbl">
              <thead><tr><th>App</th>{STEPS.map((s) => (<th key={s.key} className="r">{s.label}</th>))}</tr></thead>
              <tbody>
                {filled.map((r, i) => (
                  <tr key={i}><td>{r.name || `App ${i + 1}`}</td>{STEPS.map((s) => (<td key={s.key} className="r">{pct(rate(r[s.from], r[s.to]))}</td>))}</tr>
                ))}
              </tbody>
            </table>
          </div>
          {filled.length < 2 ? (
            <p className="lab">Add a second app to compare steps.</p>
          ) : leaks.length === 0 ? (
            <p>No step is below the median of your other apps. Nothing to fix first.</p>
          ) : (
            <>
              <strong className="hd tool-h">Fix first</strong>
              <ol className="rank">
                {leaks.slice(0, 5).map((l, i) => (
                  <li key={l.app + l.step}>
                    <span className={"pill " + (i === 0 ? "bad" : "warn")}>{i === 0 ? "First" : "Next"}</span>
                    <span>{l.app}, {l.label.toLowerCase()}: {pct(l.rate)} against {pct(l.others)} for your other apps, about {l.lost.toLocaleString("en")} people.</span>
                  </li>
                ))}
              </ol>
              <span className="lab">Prompt for your coding agent</span>
              <pre className="code">{leakPrompt(leaks[0])}</pre>
              <div><CopyButton text={leakPrompt(leaks[0])} label="Copy prompt" /></div>
            </>
          )}
        </div>
      )}
    </ToolLayout>
  );
}
