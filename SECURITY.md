# Security

## Reporting a problem

Please use GitHub's **Report a vulnerability** option on the Security tab of this repository (private reporting) instead of a public issue.

## Design notes

- **Loopback only.** The server binds to `127.0.0.1`. To publish it, put a reverse proxy in front.
- **Watch-only mode.** With `COLONY_READ_ONLY=1` the Pause / Resume / Next day endpoint is refused and the viewer hides those buttons. Use this for any public page. Error details stay in the server log.
- **Host check.** Requests whose `Host` header is not `localhost`, `127.0.0.1` or listed in `ALLOWED_HOSTS` are refused (DNS rebinding).
- **Control requests need a custom header,** which pages on other sites cannot send.
- **Headers.** Every response carries a strict Content-Security-Policy, `nosniff`, `no-referrer` and no framing.
- **Viewers cannot cause AI calls.** The colony asks the AI only from its own clock, under a daily cap. Page views and API reads never reach the AI, so a public viewer costs no extra AI usage.
- **The AI gets no tools and no outside text.** Calls run `claude -p` with tools, MCP servers, slash commands and settings disabled. Prompts are built only from the simulation's own state; no visitor input ever reaches them. If anything fails, the plain-code rule is used instead.
- **Subscription login only.** `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are removed from the environment of the AI process, so a stray key cannot cause surprise API billing.
- **No secrets in the repo.** The database (`data/`) and `.env` are git-ignored. There are no runtime dependencies.

## If you publish it

Run the reverse proxy with request rate limiting (for example nginx `limit_req`), keep `COLONY_READ_ONLY=1`, and keep the database file out of the web root.
