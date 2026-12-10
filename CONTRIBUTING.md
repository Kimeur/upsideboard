# Contributing

Thanks for wanting to help. Upsideboard is small and moves fast, so:

- **Open an issue first** for anything bigger than a typo or an obvious bug, to check it fits before you spend time on it.
- **Pull requests** go against `main`. Keep each one to a single change, explain what it fixes, and say how you tested it.
- **Running the app locally:** see `app/README.md` (Wasp 0.26.1, Node 24, Postgres). The tools have unit checks: `cd app && npm test`.
- **`app/src/cloud/`** holds the self-hosted versions of the few files upsideboard.com replaces (home page, waitlist, analytics). Keep changes for everyone outside it.
- **Security problems** go by email, not in issues: see SECURITY.md.

## Contributor License Agreement

Before your first pull request is merged, you sign the [CLA](CLA.md) once: a bot comments on the pull request, and you reply with the sentence it gives you. Your signature is recorded in `signatures/cla.json` in this repository.

Why: Upsideboard is published under the AGPL-3.0, and the same code also runs upsideboard.com, the hosted service that funds the work. The CLA lets the maintainer ship your contribution there too, and keep doing so if the license ever changes. You keep the copyright on your work and can use it however you like.
