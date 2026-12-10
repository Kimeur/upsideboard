import { page, route, type Spec } from "@wasp.sh/spec";

import { SelfHostedHomePage } from "../site/SelfHostedHome" with { type: "ref" };

// Self-hosted install: a plain home page that points to sign-in. No waitlist, and no
// privacy or terms pages; whoever runs the install publishes their own.
export const homeSpec: Spec = [
  route("LandingPageRoute", "/", page(SelfHostedHomePage), { prerender: true }),
];

// No extra <head> tags (no analytics).
export const cloudHead: string[] = [];
