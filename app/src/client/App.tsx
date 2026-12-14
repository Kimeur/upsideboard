import { useEffect } from "react";
import { Outlet, useLocation } from "react-router";
import { Toaster } from "./components/ui/toaster";
import "./Main.css";
import "../site/site.css";
// Loaded globally, not with the lazy landing route: the prerendered HTML must
// paint with these styles, or the hero flashes unstyled before hydration.
import "../cloud/cloud.css";
import { SiteFooter } from "../site/SiteFooter";
import { SiteHeader } from "../site/SiteHeader";

// The sign-in pages and Connections stand on their own: no site header or footer around them (each carries the logo,
// the theme switch and its way on).
const AUTH = new Set(["/login", "/signup", "/request-password-reset", "/password-reset", "/email-verification", "/connections"]);

export function App() {
  const { pathname, hash } = useLocation();
  const isDemo = pathname.startsWith("/demo");
  // The dashboard brings its own sidebar and header (src/dashboard): no site header, footer or skip link around it.
  const isBare = isDemo || pathname.startsWith("/dashboard") || AUTH.has(pathname.replace(/\/+$/, "") || "/");
  const current = "/" + (pathname.split("/")[1] ?? "") + "/";

  useEffect(() => {
    if (!hash || isBare) return;
    document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash, isBare]);

  return (
    <div id="top">
      {!isBare && <a className="skip" href="#main">Skip to content</a>}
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
