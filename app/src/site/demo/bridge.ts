// What the dashboard's scripts read in the demo (window.__ub, see src/dashboard/DashboardMount.tsx): the made-up
// figures of public/dashboard-ui/demo/data.json (scripts/demo-facts.mjs), nothing else. No operation of the app, no
// call to Apple: the live lookups (keyword search, Explorer, store listings) say they are off in the demo.
import { BASE, type Bridge } from "../../dashboard/DashboardMount";

const DAY = 864e5;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;

// The file was made on a fixed day. Every date in it moves by the same number of days, so that its last sales day is
// yesterday whatever the day the page is opened (else the status line would call the reports late, and Live empty).
function shift(x: unknown, days: number): unknown {
  if (typeof x === "string") {
    if (DATE.test(x)) return new Date(Date.parse(`${x}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
    if (STAMP.test(x)) return new Date(Date.parse(x) + days * DAY).toISOString();
    return x;
  }
  if (Array.isArray(x)) return x.map((v) => shift(v, days));
  if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, shift(v, days)]));
  return x;
}

type LiveSeed = { ago: number; [k: string]: unknown };
type Demo = { facts: any; alerts: unknown; ranks: unknown; targets: unknown; live: unknown };

let data: Promise<Demo> | null = null;
function load(): Promise<Demo> {
  if (data) return data;
  const next: Promise<Demo> = fetch(`${BASE}demo/data.json`, { cache: "no-cache" })
    .then((r) => {
      if (!r.ok) throw new Error(`The demo figures could not be loaded (${r.status}).`);
      return r.json();
    })
    .then((raw): Demo => {
      const now = Date.now();
      const yesterday = Date.parse(`${new Date(now - DAY).toISOString().slice(0, 10)}T12:00:00Z`);
      const days = Math.round((yesterday - Date.parse(`${raw.facts.latestSalesDate}T12:00:00Z`)) / DAY);
      const facts = shift(raw.facts, days) as any;
      facts.generatedAt = new Date(now - 25 * 60_000).toISOString(); // "checked 25 min ago"
      const events = (raw.live as LiveSeed[]).map(({ ago, ...x }) => ({ ...x, at: new Date(now - ago * 1000).toISOString() }));
      // Weeks stay Monday to Sunday: their first and last days move by whole weeks only.
      const weeks = days - (((days % 7) + 7) % 7);
      const alerts = shift(raw.alerts, days) as any, targets = shift(raw.targets, days) as any;
      alerts.weekly.forEach((w: any, i: number) => Object.assign(w, shift({ start: raw.alerts.weekly[i].start, end: raw.alerts.weekly[i].end }, weeks)));
      if (targets.week) targets.week = shift(raw.targets.week, weeks);
      return {
        facts,
        alerts,
        ranks: shift(raw.ranks, days),
        targets,
        live: { enabled: true, stored: true, events, lastEventAt: (events[0] as { at?: string })?.at ?? null, hookLastEventAt: null },
      };
    })
    .catch((e) => {
      data = null; // the next try fetches again
      throw e;
    });
  data = next;
  return next;
}

// The live lookups need an account: the views show this message instead of an answer.
const off = () => Promise.reject(Object.assign(new Error("Live App Store lookups are off in the demo."), { demo: true }));

// The demo's own memory in the browser (tour seen, alerts read…), apart from a signed-in dashboard on the same site.
const storage = {
  getItem: (k: string) => window.localStorage.getItem(`demo.${k}`),
  setItem: (k: string, v: string) => window.localStorage.setItem(`demo.${k}`, v),
  removeItem: (k: string) => window.localStorage.removeItem(`demo.${k}`),
};

export const demoBridge = (): Bridge => ({
  base: BASE,
  // Settings and Users belong to an account; Explorer and the store listing panel ask Apple live.
  off: ["settings", "users", "explore", "store-page"],
  facts: async () => ({ facts: (await load()).facts }),
  alerts: async () => (await load()).alerts,
  live: async () => (await load()).live,
  ranks: async () => (await load()).ranks,
  targets: async () => (await load()).targets,
  kw: off,
  explore: off,
  store: off,
  storage,
});
