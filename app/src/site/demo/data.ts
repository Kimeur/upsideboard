// Demo data. Every app and every figure here is made up. The figures are the 30-day totals the demo dashboard is
// built around (scripts/demo-facts.mjs writes public/dashboard-ui/demo/data.json from them).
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
