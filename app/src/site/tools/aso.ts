// App Store metadata rules, from Apple's documentation (checked 8 Dec 2026):
// - App name: 2 to 30 characters; subtitle: up to 30 characters
//   (developer.apple.com/app-store/product-page/, App Store Connect reference, App information).
// - Keywords: up to 100 bytes, each keyword longer than two characters, commas with no spaces
//   (App Store Connect reference, Platform version information; the product page says 100 characters).
// - Avoid in keywords: plurals of words already there in singular, category names or the word "app",
//   duplicate words (developer.apple.com/app-store/product-page/).
export const NAME_MAX = 30;
export const SUBTITLE_MAX = 30;
export const KEYWORDS_MAX_BYTES = 100;

export const charCount = (s: string) => [...s].length;
export const byteCount = (s: string) => new TextEncoder().encode(s).length;

export function words(s: string): string[] {
  return s
    .toLowerCase()
    .normalize("NFKC")
    .split(/[^\p{L}\p{N}']+/u)
    .map((w) => w.replace(/^'+|'+$/g, ""))
    .filter(Boolean);
}

// Simple English singular form, enough to catch "habit"/"habits", "box"/"boxes", "diary"/"diaries".
export function singular(w: string): string {
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && /(ches|shes|xes|ses|zes)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) return w.slice(0, -1);
  return w;
}

// App Store categories (names as shown on the App Store) plus words Apple tells you not to use.
export const CATEGORY_WORDS = new Set([
  "app", "apps", "books", "business", "developer", "tools", "education", "entertainment",
  "finance", "food", "drink", "games", "game", "graphics", "design", "health", "fitness",
  "kids", "lifestyle", "magazines", "newspapers", "medical", "music", "navigation", "news",
  "photo", "video", "productivity", "reference", "shopping", "social", "networking", "sports",
  "travel", "utilities", "weather",
]);

export type Issue = { level: "bad" | "warn" | "ok"; text: string };

/** The term before ":" or " - " in the name, if the name is written "<term>: <Brand>". */
export function leadTerm(name: string): string | null {
  const m = name.match(/^\s*(.+?)\s*(?::|\s[-–—]\s)\s*(.+)$/);
  return m ? m[1] : null;
}

export function checkName(name: string, subtitle: string, keywords: string): Issue[] {
  const out: Issue[] = [];
  const n = charCount(name);
  const s = charCount(subtitle);
  if (!name.trim()) out.push({ level: "warn", text: "Type your app name to start." });
  else if (n < 2) out.push({ level: "bad", text: "The name needs at least 2 characters." });
  else if (n > NAME_MAX) out.push({ level: "bad", text: `Name is ${n} characters, ${n - NAME_MAX} over Apple's ${NAME_MAX}.` });
  else out.push({ level: "ok", text: `Name: ${n} of ${NAME_MAX} characters.` });

  if (subtitle.trim()) {
    if (s > SUBTITLE_MAX) out.push({ level: "bad", text: `Subtitle is ${s} characters, ${s - SUBTITLE_MAX} over Apple's ${SUBTITLE_MAX}.` });
    else out.push({ level: "ok", text: `Subtitle: ${s} of ${SUBTITLE_MAX} characters.` });
  }

  const nw = words(name);
  const sw = words(subtitle);
  const repeated = [...new Set(sw.filter((w) => nw.map(singular).includes(singular(w))))];
  if (repeated.length)
    out.push({ level: "warn", text: `In both name and subtitle: ${repeated.join(", ")}. The subtitle has room for a different search term.` });

  const lead = leadTerm(name);
  if (name.trim() && !lead)
    out.push({ level: "warn", text: "No search term at the start of the name. A name written “<term>: <Brand>” puts the term people search for first." });

  const cats = [...new Set([...nw, ...sw].filter((w) => CATEGORY_WORDS.has(w)))];
  if (cats.length) out.push({ level: "warn", text: `Category words or “app”: ${cats.join(", ")}. Apple advises against them in keywords; in a title they take room a real term could use.` });

  if (keywords.trim()) {
    const kw = keywords.split(",").flatMap((t) => words(t));
    const inTitle = new Set([...nw, ...sw].map(singular));
    const dup = [...new Set(kw.filter((w) => inTitle.has(singular(w))))];
    if (dup.length) out.push({ level: "warn", text: `Keywords repeat words from your name or subtitle: ${dup.join(", ")}.` });
  }
  return out;
}

export type KeywordResult = {
  field: string;
  bytes: number;
  used: string[];
  dropped: { term: string; why: string }[];
  left: string[];
};

/**
 * Builds a keyword field from candidate terms, in the order given (most important first).
 * Splits phrases into single words when `split` is on, since Apple matches words across fields.
 */
export function buildKeywords(candidates: string, name: string, subtitle: string, split: boolean): KeywordResult {
  const title = new Set([...words(name), ...words(subtitle)].map(singular));
  const raw = candidates
    .split(/[,\n;]+/)
    .map((t) => t.trim().toLowerCase().replace(/\s+/g, " "))
    .filter(Boolean);
  const terms = split ? raw.flatMap((t) => words(t)) : raw;

  const seen = new Set<string>();
  const used: string[] = [];
  const dropped: { term: string; why: string }[] = [];
  const left: string[] = [];
  let field = "";

  for (const t of terms) {
    const tw = words(t);
    const key = tw.map(singular).join(" ");
    if (!key) continue;
    if (seen.has(key)) { dropped.push({ term: t, why: "repeat" }); continue; }
    seen.add(key);
    if (tw.every((w) => title.has(singular(w)))) { dropped.push({ term: t, why: "already in name or subtitle" }); continue; }
    if (tw.every((w) => CATEGORY_WORDS.has(w))) { dropped.push({ term: t, why: "category word or “app”" }); continue; }
    // App Store Connect: "One or more keywords (each greater than two characters)".
    if (tw.join(" ").length < 3) { dropped.push({ term: t, why: "under three characters" }); continue; }
    const next = field ? field + "," + t : t;
    if (byteCount(next) > KEYWORDS_MAX_BYTES) { left.push(t); continue; }
    field = next;
    used.push(t);
  }
  return { field, bytes: byteCount(field), used, dropped, left };
}

export type FunnelRow = {
  name: string;
  impressions: number;
  pageViews: number;
  downloads: number;
  trials: number;
  paid: number;
  /** The app offers a free trial. Apps without one (free, or paid up front) skip the trial and paid steps. */
  hasTrial: boolean;
};

export const STEPS = [
  { key: "open", label: "Impressions to page views", from: "impressions", to: "pageViews" },
  { key: "install", label: "Page views to downloads", from: "pageViews", to: "downloads" },
  { key: "trial", label: "Downloads to trials", from: "downloads", to: "trials" },
  { key: "pay", label: "Trials to paid", from: "trials", to: "paid" },
] as const;

export type StepKey = (typeof STEPS)[number]["key"];

export const rate = (a: number, b: number) => (a > 0 ? b / a : null);

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export type Leak = {
  app: string;
  step: StepKey;
  label: string;
  rate: number;
  others: number;
  /** People lost at this step against the median of your other apps, per period. */
  lost: number;
};

/**
 * For each app and step, compares the app's rate with the median of your other apps
 * at the same step, and counts the people that gap costs. Needs two apps or more.
 */
export const hasPaywall = (r: FunnelRow) => r.hasTrial;
const paywallStep = (k: StepKey) => k === "trial" || k === "pay";

export function findLeaks(rows: FunnelRow[]): Leak[] {
  const leaks: Leak[] = [];
  rows.forEach((r, i) => {
    for (const s of STEPS) {
      if (paywallStep(s.key) && !hasPaywall(r)) continue;
      const a = r[s.from];
      const own = rate(a, r[s.to]);
      if (own === null || a < 1) continue;
      const others = rows
        .filter((o, j) => j !== i && (!paywallStep(s.key) || hasPaywall(o)))
        .map((o) => rate(o[s.from], o[s.to]))
        .filter((x): x is number => x !== null);
      const med = median(others);
      // Ignore gaps under 10% of the median or under one person: noise, not a leak.
      if (med === null || own >= med * 0.9) continue;
      const lost = Math.round(a * (med - own));
      if (lost < 1) continue;
      leaks.push({ app: r.name || `App ${i + 1}`, step: s.key, label: s.label, rate: own, others: med, lost });
    }
  });
  return leaks.sort((x, y) => y.lost - x.lost);
}

const PROMPTS: Record<StepKey, (l: Leak) => string> = {
  open: (l) =>
    `${l.app} App Store listing. ${pct(l.rate)} of impressions open the product page; my other apps get ${pct(l.others)}.\n\nPeople decide from the icon, name and first screenshot in search results. Propose a first screenshot that shows the app's main result in one glance, with a caption of six words or fewer, and set up a Product Page Optimization test of a new icon against the current one.`,
  install: (l) =>
    `${l.app} product page. ${pct(l.rate)} of page views download; my other apps get ${pct(l.others)}.\n\nRewrite the first three screenshots so each shows one benefit with a short caption, move the strongest one first, and rewrite the promotional text (170 characters max) around the same benefit. Keep the description factual.`,
  trial: (l) =>
    `${l.app} (my stack: <SwiftUI / React Native / Flutter>, RevenueCat). ${pct(l.rate)} of downloads start a trial; my other apps get ${pct(l.others)}.\n\nShow the paywall right after the user gets the app's first real result, not on launch. Primary button: “Start free trial”. Keep a visible close button. Log paywall_shown and trial_started so the change can be measured.`,
  pay: (l) =>
    `${l.app} (RevenueCat). ${pct(l.rate)} of trials convert to paid; my other apps get ${pct(l.others)}.\n\nSchedule one local notification 24 hours before the trial renews that says what the user has done in the app so far, says plainly the subscription starts tomorrow and can be cancelled in Settings. Log trial_reminder_shown and check trial-to-paid in RevenueCat after two weeks.`,
};

export const leakPrompt = (l: Leak) => PROMPTS[l.step](l);

export function pct(x: number | null): string {
  if (x === null) return "–";
  const v = x * 100;
  return (v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2)) + "%";
}
