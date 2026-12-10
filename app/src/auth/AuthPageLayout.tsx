import { type ReactNode } from "react";
import { Seo } from "../site/Seo";
import { SELF_HOSTED } from "../site/edition";

// Colours for Wasp's built-in auth forms, from the site tokens (src/site/site.css).
export const authAppearance = {
  colors: {
    brand: "var(--acc)",
    brandAccent: "var(--acc2)",
    submitButtonText: "var(--on-acc)",
  },
};

export function AuthPageLayout({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <main id="main" className="auth">
      <Seo title={`${title} | Upsideboard`} description="Upsideboard account." path="/login" noindex />
      <div className="pn auth-pn">
        <p className="lab">
          {SELF_HOSTED ? (
            <>Accounts on this install are open to the emails its admin has invited.</>
          ) : (
            <>
              Upsideboard is in early access. Accounts are open to invited testers;
              everyone else can <a href="/#join">join the waitlist</a>.
            </>
          )}
        </p>
        {children}
      </div>
    </main>
  );
}
