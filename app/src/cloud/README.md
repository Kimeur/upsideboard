# src/cloud/

Everything here is specific to upsideboard.com, the hosted service: the marketing
landing, the waitlist, the operator's privacy and terms pages, analytics.

This folder exists in two versions:

- in the public repository (github.com/Kimeur/upsideboard), small stubs: the self-hosted
  home page, no waitlist, no analytics, `CLOUD = false`;
- in the private repository (Kimeur/upsideboard-cloud), the real files below.

The rest of the code is the same in both. Change shared code in the public repository
first, then merge it into the private one (see the private README). Only the files in
this folder, `app/deploy/cloud.conf` and the cloud-only files in `app/public/` may differ.
