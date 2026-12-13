import { type ReactNode } from "react";
import { Seo } from "../site/Seo";
import { SELF_HOSTED } from "../site/edition";
import { Mark } from "../site/Logo";

// Colours for Wasp's built-in auth forms, from the site tokens (src/site/site.css).
export const authAppearance = {
  colors: {
    brand: "var(--acc)",
    brandAccent: "var(--acc2)",
    submitButtonText: "var(--on-acc)",
  },
};

// The art half of the auth card: coral, peach and graphite bands marbled by an SVG turbulence filter, with a few
// flat blocks laid over it like a collage. Pure SVG and CSS (no script, no image file), decorative only.
function AuthArt() {
  return (
    <div className="auth-art" aria-hidden="true">
      <svg className="auth-marble" viewBox="0 0 600 800" preserveAspectRatio="xMidYMid slice">
        <defs>
          <linearGradient id="am-bands" x1="0" y1="0" x2=".45" y2=".45" spreadMethod="reflect">
            <stop offset="0" stopColor="#FFD9CC" />
            <stop offset=".14" stopColor="#F0735A" />
            <stop offset=".22" stopColor="#FFB59E" />
            <stop offset=".34" stopColor="#FFF1EC" />
            <stop offset=".42" stopColor="#E0552F" />
            <stop offset=".5" stopColor="#2A2D33" />
            <stop offset=".56" stopColor="#F28C70" />
            <stop offset=".68" stopColor="#FFE4DA" />
            <stop offset=".78" stopColor="#F0735A" />
            <stop offset=".86" stopColor="#101114" />
            <stop offset="1" stopColor="#FFB59E" />
          </linearGradient>
          <filter id="am-flow" x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence type="fractalNoise" baseFrequency="0.0024 0.0055" numOctaves="3" seed="11" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="240" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
        <rect x="-80" y="-80" width="760" height="960" fill="url(#am-bands)" filter="url(#am-flow)" />
        <g fill="#FFFFFF" opacity=".55">
          <circle cx="92" cy="210" r="5" /><circle cx="128" cy="236" r="2.5" /><circle cx="404" cy="132" r="7" />
          <circle cx="430" cy="160" r="3" /><circle cx="250" cy="520" r="4" /><circle cx="520" cy="600" r="6" />
          <circle cx="488" cy="628" r="2.5" /><circle cx="160" cy="690" r="3.5" /><circle cx="330" cy="330" r="2.5" />
        </g>
      </svg>
      <i className="ab ab-1" />
      <i className="ab ab-2" />
      <i className="ab ab-3" />
      <i className="ab ab-4" />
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
