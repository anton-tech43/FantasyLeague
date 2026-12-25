# scripts

Run from the repo root. "Prod read" reads the live database or services; "prod WRITE" changes them. Database scripts need `backend/.env` (never open it yourself).

## Everyday
- `check.sh`: every offline check, plus the iOS build when `ios/` changed (`--ios`, `--routines`, `--live` for prod reads). Run before calling work done. No writes.
- `sql.sh`: psql against production; arguments pass through. Can WRITE: wrap reads in `BEGIN READ ONLY; ...; ROLLBACK;`.
- `deploy-fn.sh`: deploy Edge Functions; refuses while a match is polled (`--during-match` overrides). Prod WRITE. Refuses uncommitted function code too (`--uncommitted` overrides).

## Git hooks and repo checks (local, read the tree only)
- `pre-commit.sh`: the git hook: secrets, then file sizes, on what is staged.
- `pre-commit-secret-scan.sh`: blocks commits holding key shapes.
- `verify-file-size.sh`: no new code file over the limit, listed ones may only shrink (`file-size-baseline.txt`; `--update` lowers counts).
- `verify-maps.sh`: every `MAP.md` still matches its folder. Run after adding, moving or deleting a file.
- `verify-push-rules.sh`: `PUSH_RULES.md` matches the code. Run after touching anything that pushes.
- `verify-tracking-plan.sh`: app events, `log_events` and `docs/TRACKING_PLAN.md` agree.
- `verify-arch-map.sh`: `docs/system-map/` matches `docs/system-map/facts.json` (`--live` also re-derives the facts, prod read).
- `arch-facts.sh`: writes `docs/system-map/facts.json` (`--print` writes nothing). Prod read.
- `test-verify-file-size.sh`, `test-pre-commit-secret-scan.sh`: self-tests in a throwaway repo.

## Production health (prod read only)
- `db-health.sh`: run first when "the app looks broken"; says which layer fails.
- `verify-push-eligible.sh`: after a news fire: nothing feed-only pushed.
- `verify-cron-auth.sh`: the cron key in Vault is usable and recent calls return 200; after any Vault or key change.
- `insights.sh`: audience, delivery and content summary.
- `tracking-digest.sh`: weekly usage digest.
- `io-attribution.sh`: what spends the Disk IO budget; run soon after a restart and again a day later.
- `post-restore.sh`: first checks after the database comes back; prints the cron pause SQL, does not run it.
- `wc-freshness.sh`: World Championship page age (tournament retired).

## Changes production
- `rotate-cron-key.sh`: new cron key in Edge secrets, Vault and `backend/.env`. Only when rotating on purpose.
