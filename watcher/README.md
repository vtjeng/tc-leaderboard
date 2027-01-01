# Leaderboard source watcher

Retired on January 1, 2027 after Phase II final scoring was captured.

The source commit `a07d12ca4eec42b525c629a0d823f99c7b0d0661` is
labelled "phase2 judge mirror: 2027-01-01T02:35 (final readability)".
All ten eligible teams have complete correctness and current readability scores.
All 12 team rows from the snapshot generated at `2027-01-01T02:35:23.322Z`
are stored in `data/phase-two.csv`.

The correlated update succeeded:
https://github.com/vtjeng/tc-leaderboard/actions/runs/53077257477
The watcher acknowledged the source version at `2027-01-01T02:45:23.512Z`
and subsequently reported unchanged data.

## Retired configuration

- Cloudflare Worker `tc-leaderboard-watch`: cron schedule removed.
- Worker secret `GITHUB_TOKEN`: removed from the current Worker.
- GitHub updater: schedule trigger removed; `workflow_dispatch` preserved.
- Wrangler `triggers.crons`: empty to prevent redeployment from restarting polling.
- Site, CSV histories, Worker code, Durable Object state, and read-only
  `GET /status` endpoint preserved.

The GitHub token was not revoked at GitHub; its previously configured expiry
remains unchanged. No renewal is needed for this retired watcher.

## Historical operation

The watcher checked the three upstream judge data paths every five minutes and
dispatched `.github/workflows/update.yml` only when their latest commits changed.
A SQLite Durable Object kept a persistent lease, pending dispatch correlation,
and the last successfully processed version. Failed runs backed off up to an hour.
An ambiguous dispatch waited 30 minutes before retrying. Duplicate rebuilds were safe.
Initial activation ran one rebuild to establish the baseline.

Public upstream commit metadata was fetched with the same token to avoid shared-IP
unauthenticated API rate limits. This required no upstream write access.
The first correlated source-watch run succeeded on December 2, 2026:
https://github.com/vtjeng/tc-leaderboard/actions/runs/46802426695

Run tests: `node --test watcher/core.test.mjs`.
Deployment source is in this directory. The Worker was uploaded through the
Cloudflare API; automatic Git builds for this separate Worker are not configured.
Preview URLs are disabled because previews must not dispatch production jobs.

To intentionally restart polling, restore a repository-scoped GitHub Actions
read/write token as the Worker secret `GITHUB_TOKEN`, restore the desired cron in
Wrangler and Cloudflare, and deploy. Keep secrets out of Git.
