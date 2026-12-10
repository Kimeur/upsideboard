import { defineEnvValidationSchema } from "wasp/env";

import * as z from "zod";
import { authEnvSchema } from "./auth/env";

// Wasp merges this schema with its built-in env var validations and uses it
// to validate `process.env` at server startup.
// https://wasp.sh/docs/project/env-vars#custom-env-var-validations
export const serverEnvValidationSchema = defineEnvValidationSchema(
  z.object({
    ...authEnvSchema.shape,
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
