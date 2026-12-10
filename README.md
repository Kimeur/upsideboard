# Upsideboard

One dashboard for all your apps. Upsideboard reads your App Store Connect, Google Play and RevenueCat data, finds where each app leaks (names, keywords, conversion, retention) and ranks what to fix first.

- **Hosted:** [upsideboard.com](https://upsideboard.com), run by its author. Nothing to install.
- **Self-hosted:** free, on your own server with Docker Compose. Your store keys and data never leave it. Guide: [SELF_HOSTING.md](SELF_HOSTING.md).

Upsideboard is in early access: today an install gives you accounts, an admin page, the demo board and three free ASO tools. The connected dashboard is being built here.

## Code

- `app/`: the whole product, a [Wasp](https://wasp.sh) app (React, Node, Prisma) started from the [open-saas](https://github.com/wasp-lang/open-saas) template. How to run it locally: [app/README.md](app/README.md).
- `app/src/cloud/`: the one place where upsideboard.com differs (its landing page, waitlist and analytics). Here it holds the self-hosted versions.
- `docker-compose.yml`, `.env.example`: the self-hosted install.

## License

GNU Affero General Public License v3.0: [LICENSE](LICENSE). Third-party notices: [NOTICE](NOTICE).

## Contributing and security

Issues and pull requests are welcome; first-time contributors sign a short CLA (a bot asks on the pull request): [CONTRIBUTING.md](CONTRIBUTING.md). Security problems go by email: [SECURITY.md](SECURITY.md).
