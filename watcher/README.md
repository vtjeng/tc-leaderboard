# Leaderboard source watcher

Checks the three upstream judge data paths every five minutes and dispatches
`.github/workflows/update.yml` only when their latest commits change.
A SQLite Durable Object keeps a persistent lease, pending dispatch correlation,
and the last successfully processed version. Failed runs back off up to an hour.
An ambiguous dispatch waits 30 minutes before retrying. Duplicate rebuilds are safe.
An initial activation runs one rebuild to establish the baseline.

## Operations

Worker: `tc-leaderboard-watch`. Read-only health: `GET /status`.
Set Worker secret `GITHUB_TOKEN` to a fine-grained token for only
`vtjeng/tc-leaderboard`, with Actions read/write. Never commit it.
Public upstream commit metadata is fetched with the same token to avoid shared-IP
unauthenticated API rate limits. This requires no upstream write access.
Token expiration or rate limits appear in the status error and Workers logs.

Run tests: `node --test watcher/core.test.mjs`.
Deploy from this directory: `npx wrangler deploy`.
The initial deployment is uploaded through the Cloudflare API from these exact
modules; automatic Git builds for this separate Worker are not configured yet.
Preview URLs are disabled because previews must not dispatch production jobs.
GitHub retains a daily fallback at 04:17 UTC (`17 4 * * *`), plus manual dispatch.
The first correlated source-watch run succeeded on December 2, 2026:
https://github.com/vtjeng/tc-leaderboard/actions/runs/46802426695
