import { useState } from "react";
import { CopyButton } from "../CopyButton";
import { ToolLayout } from "./ToolLayout";
import { KEYWORDS_MAX_BYTES, buildKeywords } from "./aso";

const PATH = "/tools/keyword-field-builder/";

const FAQ = [
  { q: "How long is the App Store keyword field?", a: "100 bytes. Apple's product page guidance says 100 characters; App Store Connect counts bytes, so letters with accents and non-Latin scripts take more than one each. This tool counts bytes." },
  { q: "Should there be spaces after the commas?", a: "No. Separate terms with commas and no spaces. Spaces are fine inside a phrase, for example “real estate”." },
  { q: "Should keywords repeat words from the app name or subtitle?", a: "No. App Store Connect says your app is already searchable by its name and company name, so don't repeat them. Apple's guidance also lists duplicate words, plurals of words you already have in singular, category names and the word “app” as things to avoid." },
  { q: "Single words or phrases?", a: "Single words fit more terms into 100 bytes. Keep a phrase when its words only make sense together. The “Split phrases into words” option does the splitting for you." },
  { q: "In what order should I list terms?", a: "Most important first. The tool fills the field in your order and moves what doesn't fit to a list you can use in another language's field or next version." },
];

export function KeywordFieldPage() {
  const [name, setName] = useState("");
  const [sub, setSub] = useState("");
  const [cands, setCands] = useState("");
  const [split, setSplit] = useState(true);
  const r = buildKeywords(cands, name, sub, split);

  return (
    <ToolLayout
      path={PATH}
      title="App Store keyword field builder"
      metaTitle="App Store keyword field builder: fit 100 bytes, no repeats | Upsideboard"
      description="Free tool: paste your search terms, get an App Store keyword field that fits Apple's 100 bytes, with no spaces, no repeats and nothing already in your name or subtitle."
      intro="Paste the terms you want to rank for, most important first. The builder drops repeats and words already in your name or subtitle, then fills the 100 bytes in your order."
      faq={FAQ}
    >
      <div className="tool-grid">
        <div className="pn tool-pn stack gap18">
          <label className="fld">App name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Habit Tracker: Brand" /></label>
          <label className="fld">Subtitle<input value={sub} onChange={(e) => setSub(e.target.value)} maxLength={80} placeholder="Daily routine and goals" /></label>
          <label className="fld">Terms to rank for, one per line or comma-separated
            <textarea rows={8} value={cands} onChange={(e) => setCands(e.target.value)} maxLength={4000} placeholder={"streak\nroutine planner\nhabits\nself care\nmorning routine"} />
          </label>
          <label className="box"><input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} />Split phrases into words</label>
        </div>
        <div className="pn tool-pn stack gap18" aria-live="polite">
          <div className="fld-row"><strong className="hd tool-h">Your keyword field</strong><span className={r.bytes > KEYWORDS_MAX_BYTES ? "cnt over" : "cnt"}>{r.bytes} / {KEYWORDS_MAX_BYTES} bytes</span></div>
          <pre className="code">{r.field || "Your field appears here."}</pre>
          {r.field && <div><CopyButton text={r.field} label="Copy field" /></div>}
          {r.left.length > 0 && (
            <div className="stack gap18"><span className="lab">Didn't fit, in your order</span><p>{r.left.join(", ")}</p></div>
          )}
          {r.dropped.length > 0 && (
            <div className="stack gap18">
              <span className="lab">Left out</span>
              <ul className="checks">
                {r.dropped.map((d, i) => (<li key={d.term + i} className="warn"><span className="pill warn">Out</span><span>{d.term}: {d.why}</span></li>))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </ToolLayout>
  );
}
