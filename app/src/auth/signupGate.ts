import { HttpError } from "wasp/server";
import type { OnBeforeSignupHook } from "wasp/server/auth";
import { CLOUD } from "../cloud/edition";

// Accounts are for invited testers only. An email can sign up only if it is
// listed in SIGNUP_ALLOWLIST or ADMIN_EMAILS (comma-separated, case ignored).
// An empty list means nobody can sign up.
function allowed(): Set<string> {
  const list = [process.env.SIGNUP_ALLOWLIST, process.env.ADMIN_EMAILS]
    .filter(Boolean)
    .join(",");
  return new Set(
    list
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

export const onBeforeSignup: OnBeforeSignupHook = async ({ providerId }) => {
  const email = providerId.providerUserId.trim().toLowerCase();
  if (!allowed().has(email)) {
    throw new HttpError(
      403,
      CLOUD
        ? "Accounts are invite-only for now. Join the waitlist on upsideboard.com."
        : "This email isn't on this install's invite list. Ask its admin to add it.",
    );
  }
};
