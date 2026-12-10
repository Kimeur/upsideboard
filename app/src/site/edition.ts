import { env } from "wasp/client";
import { CLOUD } from "../cloud/edition";

// Build flavour, fixed in src/cloud/edition.ts (the public repository says false).
// Cloud (upsideboard.com): marketing site, waitlist, legal pages, analytics.
// Self-hosted: no waitlist, no operator legal pages, no analytics; the home page
// points to sign-in and the footer links to the source code (AGPL-3.0, section 13).
export const SELF_HOSTED = !CLOUD;
export const SOURCE_URL = env.REACT_APP_SOURCE_URL;
