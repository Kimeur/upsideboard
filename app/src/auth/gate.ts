// Who may create an account. Pure functions, no Wasp imports, so scripts/auth.test.mjs can load them.
//
// Accounts are for invited people only: an email can sign up only if it is listed in
// SIGNUP_ALLOWLIST or ADMIN_EMAILS (comma-separated, case ignored). An empty list means
// nobody can sign up; "*" in SIGNUP_ALLOWLIST lets anyone sign up.

export function allowedEmails(env: { SIGNUP_ALLOWLIST?: string; ADMIN_EMAILS?: string }): Set<string> {
  return new Set(
    [env.SIGNUP_ALLOWLIST, env.ADMIN_EMAILS]
      .filter(Boolean)
      .join(",")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isInvited(allowed: Set<string>, email: string): boolean {
  return allowed.has("*") || allowed.has(email.trim().toLowerCase());
}

export const INVITE_ONLY = "This email isn't on the invite list.";

// Why a sign-up through Google (or another provider that vouches for an email) is refused,
// or null when it may go ahead. Wasp shows the text as "Validation failed: <text>".
// The email must be verified by the provider: an unverified address would let anyone
// claim an invited one, or someone else's address.
export function socialSignupRefusal({
  email,
  verified,
  allowed,
  taken,
}: {
  email: string | null | undefined;
  verified: boolean;
  allowed: Set<string>;
  taken: boolean;
}): string | null {
  const e = (email ?? "").trim().toLowerCase();
  if (!e) return "Your account has no email address, so it can't be used to sign up.";
  if (!verified) return "Verify this email address with your provider first, then try again.";
  if (!isInvited(allowed, e)) return INVITE_ONLY;
  if (taken) return "An account already uses this email. Log in with your email and password.";
  return null;
}
