import { useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router";
import { Toaster } from "./components/ui/toaster";
import "./Main.css";
import "../site/site.css";
// Loaded globally, not with the lazy landing route: the prerendered HTML must
// paint with these styles, or the hero flashes unstyled before hydration.
import "../cloud/cloud.css";
import { SiteFooter } from "../site/SiteFooter";
import { SiteHeader } from "../site/SiteHeader";
import { MagicLoader } from "../dashboard/DashboardMount";

// The sign-in pages and Connections stand on their own: no site header or footer around them (each carries the logo,
// the theme switch and its way on).
const AUTH = new Set(["/login", "/signup", "/request-password-reset", "/password-reset", "/email-verification", "/connections", "/oauth/callback"]);

export function App() {
  const { pathname, hash, search } = useLocation();
  // Back from Google: Wasp's own "Please wait" screen runs the sign-in underneath; the Magic loader covers it, so the
  // wait reads as one loading screen through to the dashboard. Wasp's error message shows instead when there is one.
  const signingIn = pathname.startsWith("/oauth/callback") && !new URLSearchParams(search).has("error");
  const isDemo = pathname.startsWith("/demo");
  // The dashboard brings its own sidebar and header (src/dashboard): no site header, footer or skip link around it.
  const isBare = isDemo || pathname.startsWith("/dashboard") || AUTH.has(pathname.replace(/\/+$/, "") || "/");
  const current = "/" + (pathname.split("/")[1] ?? "") + "/";
  // App screens take the dashboard's face (Plus Jakarta Sans); the public pages keep Inter.
  const appFace = isBare || /^\/(account|admin)(\/|$)/.test(pathname);

  useEffect(() => {
    if (!hash || isBare) return;
    document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash, isBare]);

  return (
    <div id="top" className={appFace ? "app-face" : undefined}>
      {(!isBare || pathname.startsWith("/connections")) && <a className="skip" href="#main">Skip to content</a>}
      {signingIn && <OAuthWait />}
      {isBare ? (
        <Outlet />
      ) : (
        <>
          <SiteHeader current={current} />
          <Outlet />
          <SiteFooter />
        </>
      )}
      <Toaster position="bottom-right" />
    </div>
  );
}

// The loader over Wasp's OAuth callback page. Lifted as soon as Wasp shows its error message there (the red box, the
// only element with that inline colour), and after 20 s in any case, so an error is never hidden.
function OAuthWait() {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const failed = () => !!document.querySelector('.wasp-oauth-callback-wrapper [style*="200, 30, 30"], .wasp-oauth-callback-wrapper [style*="200 30 30"]');
    const poll = setInterval(() => { if (failed()) setOn(false); }, 250);
    const t = setTimeout(() => setOn(false), 20000);
    return () => { clearInterval(poll); clearTimeout(t); };
  }, []);
  return on ? <MagicLoader text="Signing you in" /> : null;
}
