import { HttpError } from "wasp/server";
import type { OnBeforeSignupHook } from "wasp/server/auth";
import { CLOUD } from "../cloud/edition";
import { allowedEmails, isInvited } from "./gate";

// Accounts are for invited people only (see gate.ts).
// Google sign-ups are checked in userSignupFields.ts instead: here their provider user id
// is the Google account id, and the verified email is only known from the profile,
// which Wasp reads after this hook and before it creates the user. Every other provider
// is checked here on its provider user id, which for email sign-ups is the email.
export const onBeforeSignup: OnBeforeSignupHook = async ({ providerId }) => {
  if (providerId.providerName === "google") return;
  const email = providerId.providerUserId.trim().toLowerCase();
  if (!isInvited(allowedEmails(process.env), email)) {
    throw new HttpError(
      403,
      CLOUD
        ? "Accounts are invite-only for now. Join the waitlist on upsideboard.com."
        : "This email isn't on this install's invite list. Ask its admin to add it.",
    );
  }
};
