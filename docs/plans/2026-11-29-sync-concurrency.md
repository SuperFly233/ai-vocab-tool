# Lexi concurrent sync candidate

The 0.49.1 production app can still lose a concurrent write from the cloud snapshot when two devices merge from the same starting versions. The winning snapshot can hide the other device's edit until that device merges again. This reproduces a failure mode, not the cause of the reported physical device divergence.

## Database and client

The candidate passes an expected version for all six Lexi records, with null for an absent record. The authenticated Postgres function uses an account-scoped transaction lock to cover initial inserts, then checks all six revisions before writing the changed rows together. The existing ownership policies still apply. A stale snapshot returns HTTP 409 without a partial commit. The browser re-fetches and merges on a conflict, with at most two retries. The same-origin fallback uses the same RPC and receipt checks. Network failures retain the persisted local source for the next sync.

The write trigger restricts the six Lexi keys to the checked path for REST authenticated users. It returns HTTP 428 for old direct writes, including legacy fallback writes, and keeps reads compatible. Other study_store keys remain writable through their existing policies. The guard also makes the existing timestamp revision monotonically increasing for these keys. No stored record or value format needs migration.

## Verification and release

Run `node scripts/check-sync-concurrency.cjs` using the repository's isolated PGlite setup and Playwright. It sends overlapping browser requests from independent storage contexts to the sync handler. It checks stale-version retries, both new scenes and entries, deletion protection, old clients, unrelated keys, account isolation, network loss and reload, and the retry limit.

On November 30, there were no development branches on the production Supabase project. Local acceptance used the verified portable PostgreSQL 17.12 and PostgREST 16.6 releases. PostgreSQL and PostgREST both listened on loopback, with generated passwords and JWTs for synthetic users only. The runner applies the production schema and candidate migration to a new disposable cluster, then shuts down both processes.

```powershell
$env:LEXI_QA_PG_BIN = (Resolve-Path 'tmp/pgsql/bin').Path
$env:LEXI_QA_POSTGREST = (Resolve-Path 'tmp/lexi-qa-postgrest16.6/postgrest.exe').Path
node scripts/check-sync-postgrest.cjs
```

- Two distinct PostgreSQL connection PIDs waited simultaneously on the account lock. After release, PostgREST returned HTTP 200 for one request and HTTP 409 with `PT409` for the other.
- The cloud snapshot contained exactly the winning transaction before retry. Refetch and guarded resubmission retained both synthetic additions, both scenes, and the deletion marker. Receipt timestamps matched the readback.
- The old REST upsert and delete returned HTTP 428 with `PT428` without changing the saved state. Old reads still worked. A second account could not read or commit against the first account's versions, anonymous RPC access returned HTTP 401, and unrelated keys remained writable.

Sources: [EDB PostgreSQL binary releases](https://www.enterprisedb.com/download-postgresql-binaries?lang=en), [EDB 17.12-2 SHA-256](https://get.enterprisedb.com/postgresql/postgresql-17.12-2-windows-x64-binaries.zip.sha256), [PostgREST v16.6 release](https://github.com/PostgREST/postgrest/releases/tag/v16.6).

## Production sequence

1. Select the production rollout window and communicate the brief interruption of writes from old pages. No new paid resources are required for local acceptance.
2. Before any DDL, verify backup and restore access, the existing table and timestamp trigger, primary key, ownership policies, and authenticated role grants. Confirm any integration that still writes the six protected keys can update. Test only with synthetic rows in an isolated or rollback-only session.
3. Build and verify a separately versioned Cloudflare preview. Prepare the production asset promotion before applying the migration. The existing migration installs the RPC and guard in one transaction, so the old site can read but returns 428 for writes between migration and promotion.
4. After migration, confirm PostgREST schema visibility and anonymous rejection, then promote the versioned client and confirm the formal site asset version. Keep the guard enabled if post-deploy verification fails, so stale clients cannot overwrite a newer snapshot while the client is repaired. Do not consider temporarily reverting to unchecked writes a transparent rollback.
5. Have the physical iPad and iPhone each refresh and run the merge action. Compare the account code, counts and versions from the diagnostic files. Verify scene image transfer separately from the six-row transaction.

The November 30 acceptance did not provision a hosted branch, apply production DDL, deploy the candidate or access physical-device data.
