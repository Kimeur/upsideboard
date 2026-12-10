import { SignupForm } from "wasp/client/auth";
import { Link as WaspRouterLink, routes } from "wasp/client/router";
import { AuthPageLayout, authAppearance } from "./AuthPageLayout";
import { useRedirectIfLoggedIn } from "./hooks/useRedirectIfLoggedIn";

export function SignupPage() {
  useRedirectIfLoggedIn();
  return (
    <AuthPageLayout title="Sign up">
      <SignupForm appearance={authAppearance} />
      <p className="lab">
        Already have an account? <WaspRouterLink to={routes.LoginRoute.to}>Log in</WaspRouterLink>.
      </p>
    </AuthPageLayout>
  );
}
