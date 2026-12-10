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

export function App() {
  const { pathname, hash } = useLocation();
  const isDemo = pathname.startsWith("/demo");
  const current = "/" + (pathname.split("/")[1] ?? "") + "/";

  useEffect(() => {
    if (!hash || isDemo) return;
    document.getElementById(hash.slice(1))?.scrollIntoView();
  }, [hash, isDemo]);

  return (
    <div id="top">
      <a className="skip" href="#main">Skip to content</a>
      {isDemo ? (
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
