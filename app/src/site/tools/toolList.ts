export const TOOLS = [
  {
    path: "/tools/app-store-name-checker/",
    short: "App Store name checker",
    title: "App Store name and subtitle checker",
    blurb: "Counts against Apple's 30-character limits, flags repeated words and checks how many apps already start their name with your term.",
  },
  {
    path: "/tools/keyword-field-builder/",
    short: "Keyword field builder",
    title: "App Store keyword field builder",
    blurb: "Turns a list of search terms into a 100-byte keyword field: no spaces, no repeats, nothing already in your name or subtitle.",
  },
  {
    path: "/tools/funnel-leak-finder/",
    short: "Funnel leak finder",
    title: "App funnel leak finder",
    blurb: "Paste each app's impressions, page views, downloads, trials and paid. See which step leaks most against your other apps, with a prompt for your coding agent.",
  },
] as const;
