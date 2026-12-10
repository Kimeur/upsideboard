// Demo data. Every app and every figure here is made up.
// App names checked as absent from the App Store (us, gb, fr, de, jp, br, in, au, ca) on 8 Dec 2026.
import type { FunnelRow } from "../tools/aso";

export type DemoApp = Omit<FunnelRow, "hasTrial"> & {
  key: string;
  cat: string;
  model: "Subscription" | "One-time" | "Free";
  store: "iOS" | "iOS + Android";
  hue: number;
  revenue: number;
  prevRevenue: number;
  rating: number;
  ratings: number;
  keywords: { term: string; rank: number; prev: number }[];
};

export const DEMO_APPS: DemoApp[] = [
  { key: "hushcove", name: "Hushcove", cat: "Health & Fitness", model: "Subscription", store: "iOS + Android", hue: 200,
    impressions: 41800, pageViews: 3390, downloads: 1480, trials: 212, paid: 71, revenue: 2140, prevRevenue: 1890, rating: 4.7, ratings: 1320,
    keywords: [{ term: "sleep sounds", rank: 14, prev: 19 }, { term: "white noise", rank: 31, prev: 28 }, { term: "rain sounds", rank: 9, prev: 9 }] },
  { key: "moodfern", name: "Moodfern", cat: "Health & Fitness", model: "Subscription", store: "iOS", hue: 140,
    impressions: 18200, pageViews: 610, downloads: 284, trials: 41, paid: 13, revenue: 480, prevRevenue: 520, rating: 4.5, ratings: 410,
    keywords: [{ term: "mood tracker", rank: 47, prev: 52 }, { term: "mood journal", rank: 22, prev: 18 }] },
  { key: "pantrova", name: "Pantrova", cat: "Food & Drink", model: "Subscription", store: "iOS + Android", hue: 35,
    impressions: 9100, pageViews: 730, downloads: 336, trials: 9, paid: 3, revenue: 160, prevRevenue: 150, rating: 4.6, ratings: 190,
    keywords: [{ term: "pantry list", rank: 6, prev: 8 }, { term: "grocery list", rank: 88, prev: 95 }] },
  { key: "larkhollow", name: "Larkhollow", cat: "Education", model: "One-time", store: "iOS", hue: 280,
    impressions: 6400, pageViews: 540, downloads: 205, trials: 0, paid: 31, revenue: 280, prevRevenue: 300, rating: 4.8, ratings: 260,
    keywords: [{ term: "bird song", rank: 12, prev: 15 }, { term: "bird identifier", rank: 64, prev: 61 }] },
  { key: "fennory", name: "Fennory", cat: "Productivity", model: "Subscription", store: "iOS", hue: 90,
    impressions: 12600, pageViews: 980, downloads: 420, trials: 88, paid: 12, revenue: 390, prevRevenue: 410, rating: 4.4, ratings: 150,
    keywords: [{ term: "habit tracker", rank: 120, prev: 134 }, { term: "daily planner", rank: 73, prev: 70 }] },
  { key: "brineleaf", name: "Brineleaf", cat: "Food & Drink", model: "Free", store: "iOS", hue: 170,
    impressions: 3900, pageViews: 300, downloads: 140, trials: 0, paid: 0, revenue: 0, prevRevenue: 0, rating: 4.6, ratings: 70,
    keywords: [{ term: "pickling recipes", rank: 4, prev: 5 }] },
  { key: "saltmoor", name: "Saltmoor", cat: "Weather", model: "Subscription", store: "iOS + Android", hue: 220,
    impressions: 7700, pageViews: 590, downloads: 260, trials: 37, paid: 15, revenue: 410, prevRevenue: 330, rating: 4.7, ratings: 230,
    keywords: [{ term: "tide times", rank: 17, prev: 23 }, { term: "tide chart", rank: 11, prev: 12 }] },
];

// Deterministic made-up daily revenue: same chart on every load, server and browser alike.
function seeded(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

export function dailyRevenue(app: DemoApp, days = 30): number[] {
  const rnd = seeded(app.key.length * 7919 + app.revenue + 13);
  const base = app.revenue / days;
  const growth = (app.revenue - app.prevRevenue) / app.prevRevenue || 0;
  const raw = Array.from({ length: days }, (_, i) => {
    const trend = 1 - growth / 2 + (growth * i) / (days - 1);
    const weekend = i % 7 === 5 || i % 7 === 6 ? 1.18 : 1;
    return Math.max(0, base * trend * weekend * (0.75 + rnd() * 0.5));
  });
  // Scale so the days add up to the app's 30-day revenue.
  const total = raw.reduce((a, b) => a + b, 0) || 1;
  return raw.map((v) => (v * app.revenue) / total);
}

export const funnelRows = (apps: DemoApp[]): FunnelRow[] =>
  apps.map((a) => ({ ...a, hasTrial: a.model === "Subscription" }));

export const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
export const money = (n: number) => "$" + Math.round(n).toLocaleString("en");
export const num = (n: number) => n.toLocaleString("en");
export const delta = (a: number, b: number) => (b > 0 ? (a - b) / b : null);
