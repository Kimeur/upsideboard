import { useState } from "react";
import { ToolLayout } from "./ToolLayout";
import { NAME_MAX, SUBTITLE_MAX, charCount, checkName, leadTerm } from "./aso";

const PATH = "/tools/app-store-name-checker/";
const COUNTRIES: [string, string][] = [
  ["us", "United States"], ["gb", "United Kingdom"], ["ca", "Canada"], ["au", "Australia"],
  ["in", "India"], ["de", "Germany"], ["fr", "France"], ["es", "Spain"], ["it", "Italy"],
  ["br", "Brazil"], ["mx", "Mexico"], ["jp", "Japan"], ["kr", "South Korea"],
];

type Hit = { trackName: string; userRatingCount?: number; trackViewUrl: string };
type Search = { term: string; country: string; starts: number; total: number; top: Hit[] };

const FAQ = [
  { q: "How long can an App Store app name be?", a: "Up to 30 characters, and at least 2. The subtitle can also be up to 30 characters. Both are set in App Store Connect for each language." },
  { q: "Should the search term go first in the app name?", a: "Put the term people search for at the start, written “<term>: <Brand>” or “<term> - <Brand>”, and keep your brand after it: App Review guideline 2.3.7 asks for a unique app name, limited to 30 characters." },
  { q: "Should the subtitle repeat words from the name?", a: "No. Apple's guidance is to avoid duplicate words. A word already in the name gains nothing in the subtitle, so use the space for another term people search for." },
  { q: "How does the competition check work?", a: "It sends your term to Apple's public iTunes Search API for the storefront you pick, reads the top 25 apps and counts how many names already start with your term. Few names starting with it, and a first result with few ratings, means the term is easier to win." },
  { q: "Is anything saved?", a: "No. The checks run in your browser. Only the competition check sends your term to Apple's search API; Upsideboard stores nothing." },
];

export function NameCheckerPage() {
  const [name, setName] = useState("");
  const [sub, setSub] = useState("");
  const [kw, setKw] = useState("");
  const [country, setCountry] = useState("us");
  const [search, setSearch] = useState<Search | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const issues = checkName(name, sub, kw);
  const lead = leadTerm(name);
  const term = (lead ?? name).trim();

  async function runSearch() {
    if (!term) return;
    setBusy(true); setErr("");
    try {
      const u = new URL("https://itunes.apple.com/search");
      u.search = new URLSearchParams({ term, entity: "software", limit: "25", country }).toString();
      const res = await fetch(u);
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as { results: Hit[] };
      const t = term.toLowerCase();
      const starts = json.results.filter((r) => r.trackName.toLowerCase().startsWith(t)).length;
      setSearch({ term, country, starts, total: json.results.length, top: json.results.slice(0, 5) });
    } catch {
      setErr("Apple's search didn't answer. Wait a minute and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ToolLayout
      path={PATH}
      title="App Store name and subtitle checker"
      metaTitle="App Store name and subtitle checker: 30-character limits | Upsideboard"
      description="Free check for your App Store name, subtitle and keywords: Apple's 30-character limits, repeated words, the search term placed first, and how many apps already start their name with it."
      intro="Type your app name, subtitle and keywords. Each line checks against Apple's rules as you type, and one button counts how many apps already start their name with your term."
      faq={FAQ}
    >
      <div className="tool-grid">
        <div className="pn tool-pn stack gap18">
          <label className="fld">
            <span className="fld-row"><span>App name</span><span className={charCount(name) > NAME_MAX ? "cnt over" : "cnt"}>{charCount(name)} / {NAME_MAX}</span></span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Habit Tracker: Brand" maxLength={80} />
          </label>
          <label className="fld">
            <span className="fld-row"><span>Subtitle</span><span className={charCount(sub) > SUBTITLE_MAX ? "cnt over" : "cnt"}>{charCount(sub)} / {SUBTITLE_MAX}</span></span>
            <input value={sub} onChange={(e) => setSub(e.target.value)} placeholder="Daily routine and goals" maxLength={80} />
          </label>
          <label className="fld">
            <span className="fld-row"><span>Keywords (optional)</span></span>
            <input value={kw} onChange={(e) => setKw(e.target.value)} placeholder="streak,routine,planner" maxLength={200} />
          </label>
        </div>
        <div className="pn tool-pn stack gap18" aria-live="polite">
          <strong className="hd tool-h">Checks</strong>
          <ul className="checks">
            {issues.map((i) => (<li key={i.text} className={i.level}><span className={"pill " + i.level}>{i.level === "ok" ? "Fine" : i.level === "warn" ? "Look" : "Fix"}</span><span>{i.text}</span></li>))}
          </ul>
          <div className="stack gap18 comp">
            <strong className="hd tool-h">Competition for “{term || "your term"}”</strong>
            <div className="actions">
              <label className="fld inline">Storefront
                <select value={country} onChange={(e) => setCountry(e.target.value)}>
                  {COUNTRIES.map(([c, n]) => (<option key={c} value={c}>{n}</option>))}
                </select>
              </label>
              <button type="button" className="btn sm" disabled={!term || busy} onClick={runSearch}>{busy ? "Searching…" : "Check the App Store"}</button>
            </div>
            {err && <p className="msg err">{err}</p>}
            {search && (
              <div className="stack gap18">
                <p>
                  <span className={"pill " + (search.starts >= 5 ? "bad" : search.starts >= 3 ? "warn" : "ok")}>{search.starts >= 5 ? "Crowded" : search.starts >= 3 ? "Busy" : "Open"}</span>{" "}
                  {search.starts} of the top {search.total} apps for “{search.term}” start their name with it ({search.country.toUpperCase()} store).
                </p>
                <table className="tbl">
                  <thead><tr><th>Top results</th><th className="r">Ratings</th></tr></thead>
                  <tbody>
                    {search.top.map((h) => (
                      <tr key={h.trackViewUrl}><td><a href={h.trackViewUrl} rel="noopener noreferrer nofollow" target="_blank">{h.trackName}</a></td><td className="r">{(h.userRatingCount ?? 0).toLocaleString("en")}</td></tr>
                    ))}
                  </tbody>
                </table>
                <p className="lab">Live from Apple's iTunes Search API. Results change by storefront and by day.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </ToolLayout>
  );
}
