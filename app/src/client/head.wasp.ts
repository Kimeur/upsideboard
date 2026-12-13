import { type App } from "@wasp.sh/spec";

// Site-wide tags only. Each page sets its own title, description, canonical,
// Open Graph tags and JSON-LD through `src/site/Seo.tsx` (React 19 hoists them).
export const head: App["head"] = [
  "<meta name='theme-color' content='#FFFFFF' />",
  "<meta name='color-scheme' content='light dark' />",
  // Sets <html data-theme> from the saved choice or the system setting before the first paint (public/theme.js).
  "<script src='/theme.js'></script>",
  "<meta property='og:site_name' content='Upsideboard' />",
  "<link rel='icon' href='/favicon.svg' type='image/svg+xml' />",
  "<link rel='apple-touch-icon' href='/apple-touch-icon.png' />",
  "<link rel='preload' href='/fonts/space-grotesk-latin-wght-normal.woff2' as='font' type='font/woff2' crossOrigin='anonymous' />",
];
