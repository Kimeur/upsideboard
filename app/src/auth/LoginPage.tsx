import { LoginForm } from "wasp/client/auth";
import { Link as WaspRouterLink, routes } from "wasp/client/router";
import { AuthPageLayout, authAppearance } from "./AuthPageLayout";
import { useRedirectIfLoggedIn } from "./hooks/useRedirectIfLoggedIn";

export function LoginPage() {
  useRedirectIfLoggedIn();
  return (
    <AuthPageLayout title="Log in">
      <LoginForm appearance={authAppearance} />
      <p className="lab">
        No account yet? <WaspRouterLink to={routes.SignupRoute.to}>Sign up</WaspRouterLink>.
        Forgot your password?{" "}
        <WaspRouterLink to={routes.RequestPasswordResetRoute.to}>Reset it</WaspRouterLink>.
      </p>
    </AuthPageLayout>
  );
}
