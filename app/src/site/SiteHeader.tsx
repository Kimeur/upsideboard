import { useEffect, useState } from "react";
import { Logo } from "./Logo";
import { SELF_HOSTED } from "./edition";

const NAV = [
  ...(SELF_HOSTED ? [] : [{ href: "/#board", label: "How it works" }]),
  { href: "/demo/", label: "Demo" },
  { href: "/tools/", label: "Free tools" },
];
// Self-hosted installs have no waitlist: the call to action is sign-in.
const CTA = SELF_HOSTED
  ? { href: "/login", label: "Log in" }
  : { href: "/#join", label: "Join the waitlist" };

export function SiteHeader({ current }: { current?: string }) {
  const [stuck, setStuck] = useState(false);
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
          <a href={CTA.href} className="cta">{CTA.label}</a>
          <details className="mnav">
            <summary aria-label="Menu">Menu</summary>
            <div className="mnav-pn">
              {NAV.map((n) => (<a key={n.href} href={n.href}>{n.label}</a>))}
              <a href={CTA.href} className="mjoin">{CTA.label}</a>
            </div>
          </details>
        </nav>
      </div>
    </header>
  );
}
