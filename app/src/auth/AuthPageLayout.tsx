import { type ReactNode } from "react";
import { Logo } from "../site/Logo";
import { ThemeToggle } from "../site/ThemeToggle";
import { Seo } from "../site/Seo";
import { SELF_HOSTED } from "../site/edition";
import marble from "./auth-marble.webp";

// Colours for Wasp's built-in auth forms, from the site tokens (src/site/site.css).
export const authAppearance = {
  colors: {
    brand: "var(--acc)",
    brandAccent: "var(--acc2)",
    submitButtonText: "var(--on-acc)",
  },
};

// The art half of the auth card: the marbled coral painting (auth-marble.webp), kept moving like wet paint by a
// slowly changing displacement filter. Decorative only; still on small screens and under reduced motion (site.css).
function AuthArt() {
  return (
    <div className="auth-art" aria-hidden="true">
      <svg className="auth-marble" viewBox="0 0 1086 1448" preserveAspectRatio="xMidYMid slice">
        <defs>
          <filter id="am-liquid" x="0" y="0" width="100%" height="100%">
            <feTurbulence type="fractalNoise" baseFrequency="0.0032 0.0048" numOctaves="2" seed="4">
              <animate attributeName="baseFrequency" dur="22s" repeatCount="indefinite" values="0.0032 0.0048;0.0046 0.0034;0.0036 0.0056;0.0032 0.0048" />
            </feTurbulence>
            <feDisplacementMap in="SourceGraphic" scale="46" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
        <image href={marble} x="-40" y="-40" width="1166" height="1528" preserveAspectRatio="xMidYMid slice" filter="url(#am-liquid)" />
      </svg>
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
      {/* No site header or footer on these pages: the logo leads home, the switch sets the theme. */}
      <div className="auth-pn">
        <div className="auth-top"><Logo /><ThemeToggle /></div>
        <div className="auth-form">
          <h1 className="auth-h">{heading ?? title}</h1>
          {sub && <p className="auth-sub">{sub}</p>}
          {children}
        </div>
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
      <aside className="auth-side" aria-label="About Upsideboard">
        <AuthArt />
        <div className="auth-side-t">
          <p className="auth-side-k">upsideboard</p>
          <p className="auth-side-h">Every app you ship, on one board.</p>
          <p className="auth-side-p">Downloads, revenue, ratings and keywords from App Store Connect, Google Play and RevenueCat, with the next step for each app.</p>
          <div className="auth-side-card">
            <p className="auth-side-ch">Find the upside in every app</p>
            <p className="auth-side-cp">Connect your store keys once. Upsideboard collects the figures every hour and shows what moved.</p>
          </div>
        </div>
      </aside>
    </main>
  );
}
