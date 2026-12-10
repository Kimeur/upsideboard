import * as z from "zod";

export const authEnvSchema = z.object({
  // Invited testers who may sign up (see signupGate.ts). Admins are always allowed.
  SIGNUP_ALLOWLIST: z.string().default(""),
  ADMIN_EMAILS: z
    .string()
    .default("")
    .transform((val) =>
      val
        .split(",")
        .map((email) => email.trim())
        .filter(Boolean),
    ),
});
