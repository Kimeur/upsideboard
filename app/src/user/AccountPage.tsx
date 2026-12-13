import { useEffect } from "react";

// Settings moved into the dashboard (its Settings view, under the sidebar). Old links, such as "Stop these emails"
// in alert emails, land here: send them on with a full page load (the dashboard boots its scripts on one).
export function AccountPage() {
  useEffect(() => { window.location.replace("/dashboard#settings"); }, []);
  return null;
}
