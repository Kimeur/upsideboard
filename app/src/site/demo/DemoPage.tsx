import markup from "../../dashboard/dashboard.html?raw";
import { DashboardMount } from "../../dashboard/DashboardMount";
import { Seo } from "../Seo";
import { SELF_HOSTED } from "../edition";
import { demoBridge } from "./bridge";

// The demo is the real dashboard (same markup, scripts, styles and views as /dashboard) on made-up figures: seven
// apps that do not exist (data.ts), run through the real pipeline by scripts/demo-facts.mjs. No account, no operation.
const NEXT = SELF_HOSTED ? { href: "/login", label: "Log in" } : { href: "/#join", label: "Join the waitlist" };

// The account menu of the sidebar (Settings, Connections, log out) leads nowhere without an account: the demo shows the
// way back to the site and the next step instead.
const DEMO_MARKUP = markup.replace(
  /<div class="side-user" id="side-user">[\s\S]*?<\/div>/,
  `<div class="side-user" id="side-user"><nav class="side-links" aria-label="Upsideboard">
    <a href="/">Upsideboard home</a>
    <a href="${NEXT.href}">${NEXT.label}</a>
    <button type="button" class="side-tour" data-tour="side">Take the tour</button>
  </nav></div>`,
);

export function DemoPage() {
  return (
    <>
      <Seo
        title="Upsideboard demo: the dashboard with seven made-up apps"
        description="Click through the real Upsideboard dashboard with seven made-up apps and made-up figures: overview, live feed, opportunities, acquisition, App Store page, engagement, retention, quality, monetization, countries and keywords."
        path="/demo/"
        noindex
      />
      <div className="dbanner" role="note">
        <span><strong>Demo:</strong> seven made-up apps, made-up figures. Nothing here is real data.</span>
        <a href={NEXT.href}>{NEXT.label}</a>
      </div>
      {/* The made-up apps have no App Store page: no "Not on the App Store yet" chip on their pages. */}
      <style dangerouslySetInnerHTML={{ __html: ".ap-name > .chip{display:none}" }} />
      <DashboardMount markup={DEMO_MARKUP} bridge={demoBridge} loading="Loading the demo…" />
    </>
  );
}
