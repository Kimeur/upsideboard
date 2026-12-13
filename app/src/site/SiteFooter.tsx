import { Logo } from "./Logo";
import { CONTACT_EMAIL } from "./config";
import { SELF_HOSTED, SOURCE_URL } from "./edition";
import { TOOLS } from "./tools/toolList";

export function SiteFooter() {
  return (
    <footer className="foot">
      <div className="wrap">
        <div className="foot-main">
          <div className="stack foot-brand">
            <Logo />
            <p>Every app you ship on one board, the upside in each, and the prompt that gets it.</p>
            {SELF_HOSTED ? (
              <a href="/login" className="btn gh sm">Log in</a>
            ) : (
              <a href="/#join" className="btn gh sm">Join the waitlist</a>
            )}
          </div>
          <nav className="foot-cols" aria-label="Footer">
            <div className="stack">
              <span className="lab">Product</span>
              {!SELF_HOSTED && <a href="/#board">How it works</a>}
              {!SELF_HOSTED && <a href="/#keys">Security</a>}
              <a href="/demo/">Demo</a>
              {!SELF_HOSTED && <a href="/guides/">Guides</a>}
              {!SELF_HOSTED && <a href="/#faq">Questions</a>}
              <a href={SOURCE_URL}>{SELF_HOSTED ? "Source code" : "Open source"}</a>
            </div>
            <div className="stack">
              <span className="lab">Free tools</span>
              {TOOLS.map((t) => (<a key={t.path} href={t.path}>{t.short}</a>))}
            </div>
            {!SELF_HOSTED && (
              <div className="stack">
                <span className="lab">Contact</span>
                <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
                <a href="https://gazouzi.com/">gazouzi.com</a>
                <a href="/privacy/">Privacy</a>
                <a href="/terms/">Terms</a>
              </div>
            )}
          </nav>
        </div>
        <p className="foot-word hd" aria-hidden="true"><span className="fw-up">upside</span><span>board</span></p>
        <div className="foot-base">
          <span>
            {SELF_HOSTED
              ? "Upsideboard © 2026 Marouane Gazouzi, AGPL-3.0. Self-hosted install. Not affiliated with Apple, Google or RevenueCat."
              : "© 2026 Marouane Gazouzi. Not affiliated with Apple, Google or RevenueCat."}
          </span>
          <a href="#top" className="totop">Back to top</a>
        </div>
      </div>
    </footer>
  );
}
