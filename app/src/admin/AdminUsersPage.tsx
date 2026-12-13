import { useEffect } from "react";

// Accounts moved into the dashboard (its Users view, for admins). Old links land here and are sent on.
export function AdminUsersPage() {
  useEffect(() => { window.location.replace("/dashboard#users"); }, []);
  return null;
}
