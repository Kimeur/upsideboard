import { useEffect, useState } from "react";
import { useAuth } from "wasp/client/auth";
import { Logo } from "./Logo";
import { SELF_HOSTED } from "./edition";
import { ThemeToggle } from "./ThemeToggle";

const NAV = [
  ...(SELF_HOSTED ? [] : [{ href: "/#board", label: "How it works" }]),
  { href: "/demo/", label: "Demo" },
  { href: "/tools/", label: "Free tools" },
  // The guides are upsideboard.com pages (src/cloud/guides), not part of a self-hosted install.
  ...(SELF_HOSTED ? [] : [{ href: "/guides/", label: "Guides" }]),
];
// Self-hosted installs have no waitlist: the call to action is sign-in.
const CTA = SELF_HOSTED
  ? { href: "/login", label: "Log in" }
  : { href: "/#join", label: "Join the waitlist" };

// Signed in: the call to action leads to the person's dashboard instead.
const SIGNED_IN_CTA = { href: "/dashboard", label: "Dashboard" };

export function SiteHeader({ current }: { current?: string }) {
  const [stuck, setStuck] = useState(false);
  // Prerendered pages render signed out first; the link switches once the session is known.
  // The session is only read after mount: useAuth can answer from its cache on the very first
  // render, which would differ from the prerendered HTML (React hydration error #418).
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const { data: user } = useAuth();
  const cta = mounted && user ? SIGNED_IN_CTA : CTA;
  useEffect(() => {
    const onScroll = () => setStuck(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className={"top" + (stuck ? " stuck" : "")}>
      <div className="wrap">
        <Logo />
        <nav className="nav" aria-label="Main">
          {NAV.map((n) => (
            <a key={n.href} href={n.href} className="nl" aria-current={current === n.href ? "page" : undefined}>
              {n.label}
            </a>
          ))}
          <ThemeToggle className="nav-tt" />
          <a href={cta.href} className="cta">{cta.label}</a>
          <details className="mnav">
            <summary aria-label="Menu">Menu</summary>
            <div className="mnav-pn">
              {NAV.map((n) => (<a key={n.href} href={n.href}>{n.label}</a>))}
              <a href={cta.href} className="mjoin">{cta.label}</a>
            </div>
          </details>
        </nav>
      </div>
    </header>
  );
}
