import { Seo } from "./Seo";
import { SOURCE_URL } from "./edition";

// Home page of a self-hosted install (src/cloud/edition.ts says CLOUD = false). The cloud
// build serves the marketing landing at "/" instead (see site.wasp.ts).
export function SelfHostedHomePage() {
  return (
    <main id="main" className="page">
      <Seo title="Upsideboard" description="Self-hosted Upsideboard." path="/" noindex />
      <h1 className="hd">Upsideboard</h1>
      <p>
        This Upsideboard runs on its own server. <a href="/login">Log in</a> or{" "}
        <a href="/signup">create an account</a> if your email is on this install's invite list.
      </p>
      <p>
        Meanwhile, try the <a href="/demo/">demo board</a> or the <a href="/tools/">free tools</a>.
        Source code: <a href={SOURCE_URL}>{SOURCE_URL.replace(/^https?:\/\//, "")}</a>.
      </p>
    </main>
  );
}
