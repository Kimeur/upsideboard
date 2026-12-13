import { type ReactNode } from "react";
import { Seo } from "../site/Seo";
import { SELF_HOSTED } from "../site/edition";
import { Mark } from "../site/Logo";
import marble from "./auth-marble.webp";

// Colours for Wasp's built-in auth forms, from the site tokens (src/site/site.css).
export const authAppearance = {
  colors: {
    brand: "var(--acc)",
    brandAccent: "var(--acc2)",
    submitButtonText: "var(--on-acc)",
  },
};

// The art half of the auth card: a marbled coral painting (auth-marble.webp) with the logo on a glass tile.
// Decorative only.
function AuthArt() {
  return (
    <div className="auth-art" aria-hidden="true">
      <img className="auth-marble" src={marble} alt="" width={1086} height={1448} decoding="async" />
      <span className="ab ab-mark"><Mark /></span>
    </div>
  );
}

export function AuthPageLayout({
  title,
  heading,
  sub,
  children,
}: {
  title: string;
  // The big line above the form; the page's title when not given.
  heading?: string;
  sub?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main id="main" className="auth">
      <Seo title={`${title} | Upsideboard`} description="Upsideboard account." path="/login" noindex />
      <div className="auth-card">
        <div className="auth-pn">
          <h1 className="auth-h">{heading ?? title}</h1>
          {sub && <p className="auth-sub">{sub}</p>}
          {children}
          <p className="auth-note">
            {SELF_HOSTED ? (
              <>Accounts on this install are open to the emails its admin has invited.</>
            ) : (
              <>
                Upsideboard is in early access. Accounts are open to invited testers;
                everyone else can <a href="/#join">join the waitlist</a>.
              </>
            )}
          </p>
        </div>
        <AuthArt />
      </div>
    </main>
  );
}
