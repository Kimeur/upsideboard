import { defineEnvValidationSchema } from "wasp/env";

import * as z from "zod";
import { authEnvSchema } from "./auth/env";

// Wasp merges this schema with its built-in env var validations and uses it
// to validate `process.env` at server startup.
// https://wasp.sh/docs/project/env-vars#custom-env-var-validations
export const serverEnvValidationSchema = defineEnvValidationSchema(
  z.object({
    ...authEnvSchema.shape,
    // 32 random bytes in base64 (openssl rand -base64 32). Encrypts store keys at rest.
    // Optional so an install starts without it; keys can't be saved until it is set.
    // Keep it out of database backups: whoever has both can read the keys.
    ENCRYPTION_KEY: z.string().optional(),
    // The key before a change, so values written with it can still be read.
    ENCRYPTION_KEY_PREVIOUS: z.string().optional(),
    // AdMob (optional): an OAuth client of type Web application in Google Cloud, with the AdMob API enabled and
    // <PUBLIC_URL>/connections as authorized redirect URI. Without both, the AdMob part is hidden.
    ADMOB_CLIENT_ID: z.string().optional(),
    ADMOB_CLIENT_SECRET: z.string().optional(),
  }),
);

// Client env vars (prefixed with `REACT_APP_`), read at build time. The waitlist
// endpoint and the Umami site id are public constants in `src/cloud/`.
// Both have defaults, so the upsideboard.com build needs none of them.
export const clientEnvValidationSchema = defineEnvValidationSchema(
  z.object({
    // Public address used in canonical and share tags, no trailing slash.
    REACT_APP_SITE_URL: z.string().url().default("https://upsideboard.com"),
    // Where the running code's source is published (AGPL-3.0, section 13).
    REACT_APP_SOURCE_URL: z.string().url().default("https://github.com/Kimeur/upsideboard"),
  }),
);
