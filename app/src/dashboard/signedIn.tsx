import { useEffect, type ComponentType } from "react";
import { useAuth } from "wasp/client/auth";
import type { User } from "wasp/entities";
import { MagicLoader } from "./DashboardMount";

// Instead of authRequired: Wasp shows its own spinner while it checks the session, then the page showed the Magic
// loader, two loading screens one after the other. Here the Magic loader covers the check too. Signed out: to /login.
// (Every operation still checks the session on the server; this only decides what the browser shows.)
export function signedIn<P extends { user: User }>(Page: ComponentType<P>, loading = "Magic is on its way") {
  return function SignedInPage(props: Omit<P, "user">) {
    const { data: user, isLoading } = useAuth();
    const out = !isLoading && !user;
    useEffect(() => {
      if (out) window.location.replace("/login");
    }, [out]);
    if (!user) return <MagicLoader text={loading} />;
    return <Page {...(props as P)} user={user} />;
  };
}
