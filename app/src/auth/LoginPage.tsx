import { LoginForm } from "wasp/client/auth";
import { Link as WaspRouterLink, routes } from "wasp/client/router";
import { AuthPageLayout, authAppearance } from "./AuthPageLayout";
import { useRedirectIfLoggedIn } from "./hooks/useRedirectIfLoggedIn";

export function LoginPage() {
  useRedirectIfLoggedIn();
  return (
    <AuthPageLayout title="Log in" heading="Back to your board." sub="Log in to see what moved across your apps.">
      <LoginForm appearance={authAppearance} />
      <p className="auth-alt">
        No account yet? <WaspRouterLink to={routes.SignupRoute.to}>Sign up</WaspRouterLink>.
        Forgot your password?{" "}
        <WaspRouterLink to={routes.RequestPasswordResetRoute.to}>Reset it</WaspRouterLink>.
      </p>
    </AuthPageLayout>
  );
}
