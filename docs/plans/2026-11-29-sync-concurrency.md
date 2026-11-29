# Lexi concurrent sync candidate

The 0.49.1 production app can still lose a concurrent write from the cloud snapshot when two devices merge from the same starting versions. The winning snapshot can hide the other device's edit until that device merges again. This reproduces a failure mode, not the cause of the reported physical device divergence.

## Database and client

The candidate passes an expected version for all six Lexi records, with null for an absent record. The authenticated Postgres function uses an account-scoped transaction lock to cover initial inserts, then checks all six revisions before writing the changed rows together. The existing ownership policies still apply. A stale snapshot returns HTTP 409 without a partial commit. The browser re-fetches and merges on a conflict, with at most two retries. The same-origin fallback uses the same RPC and receipt checks. Network failures retain the persisted local source for the next sync.

The write trigger restricts the six Lexi keys to the checked path for REST authenticated users. It returns HTTP 428 for old direct writes, including legacy fallback writes, and keeps reads compatible. Other study_store keys remain writable through their existing policies. The guard also makes the existing timestamp revision monotonically increasing for these keys. No stored record or value format needs migration.

## Verification and release

Run `node scripts/check-sync-concurrency.cjs` using the repository's isolated PGlite setup and Playwright. It sends overlapping browser requests from independent storage contexts to the real sync handler and uses the migration in PGlite. It checks stale-version conflicts, both new scenes and entries, historic record deletion, old clients, unrelated keys, account isolation, network loss and reload, and bounded retries. The requests overlap at the API boundary. The PGlite SQL adapter serializes queries on its connection, so hosted Postgres multi-session lock behavior and PostgREST compatibility remain staging checks.

Before production, run the migration and the client together in isolated hosted staging against two independent Postgres sessions and confirm that stale clients receive 428 and can recover by reload and merge. Coordinate the migration and asset rollout because the new client requires the RPC and old pages cannot submit once the guard is active. Keep the normal backup/export paths available while rolling out. Production and physical-device diagnostics are separate verification steps.
