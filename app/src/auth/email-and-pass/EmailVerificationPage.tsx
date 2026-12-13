import { VerifyEmailForm } from "wasp/client/auth";
import { Link as WaspRouterLink, routes } from "wasp/client/router";
import { AuthPageLayout, authAppearance } from "../AuthPageLayout";

export function EmailVerificationPage() {
  return (
    <AuthPageLayout title="Verify your email">
      <VerifyEmailForm appearance={authAppearance} />
      <p className="auth-alt">
        Done? <WaspRouterLink to={routes.LoginRoute.to}>Log in</WaspRouterLink>.
      </p>
    </AuthPageLayout>
  );
}
