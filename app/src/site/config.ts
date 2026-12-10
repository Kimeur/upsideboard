import { env } from "wasp/client";

// Public address of this build: https://upsideboard.com unless a self-hosted
// build sets REACT_APP_SITE_URL (the Dockerfile sets it from PUBLIC_URL).
export const SITE_URL = env.REACT_APP_SITE_URL;
export const CONTACT_EMAIL = "hello@upsideboard.com";
export const OWNER = "Marouane Gazouzi";
