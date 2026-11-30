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

## November 30 release-readiness check

- [Pages preview](https://6bae761a.ai-vocab-tool.pages.dev) serves v0.49.2. All 205 static resources matched the local build. Anonymous sync, Anki, sources and media-v2 requests returned 401. The two-browser test passed using these deployed assets with intercepted API calls and isolated synthetic data.
- [Pages rollback target](https://0c878df0.ai-vocab-tool.pages.dev), ID `0c878df0-d98e-4777-9529-be1d4e4e9ca2`, is a successful production deployment. The immutable target and live site served identical v0.49.1 app bytes and sync authentication behavior. No live rollback was invoked.
- The production catalog query returned PostgreSQL `28P01` for the Supabase SQL connection. Live RLS, grants, timestamp trigger and primary key were therefore not confirmed. The organization is on the Free plan. No restorable production export was verified. Use a trusted, authorized database connection to make and verify a private logical export before applying DDL. [Supabase backup documentation](https://supabase.com/docs/guides/platform/backups)

### Rollback drill

1. If 0.49.2 fails after promotion, select the pinned 0.49.1 production deployment from the Cloudflare Pages Deployments actions. Keep the database guard enabled during this front-end rollback. It permits old reads and returns 428 for old writes, preserving local work while the upgraded client is repaired. [Cloudflare Pages rollback procedure](https://developers.cloudflare.com/pages/configuration/rollbacks/)
2. Verify the URL and app version, anonymous 401, and authenticated read-only access. Re-promote the corrected guarded build before telling users to merge. Preserve rather than overwrite their local copies.
3. An emergency database rollback can disable only the guard trigger with `ALTER TABLE public.study_store DISABLE TRIGGER z_lexi_guard_sync_write`. On reactivation use `ENABLE TRIGGER` on the same trigger. Review this separately: disabling the guard reopens unchecked legacy writes and the original overwrite risk. The local rehearsal does the disable and a synthetic old-client update inside one transaction and rolls it back. It then confirms that the prior rows and HTTP 428 remain in effect. Neither procedure restores an old data snapshot.

At this checkpoint, production migration and promotion were blocked on production metadata access and a verified backup. The subsequent handoff and release are recorded below.

## Frozen release handoff

The database operator subsequently reported that the production SQL connection was reachable and that the table constraints, trigger, RLS policies and authenticated grants were checked. That operator owns the private snapshot and migration. Promotion remains pending their confirmation that the snapshot is verified, the guarded RPC and write trigger are installed, and PostgREST has loaded the schema.

- Candidate runtime commit: `cc77c1c`
- Frozen preview: [0.49.2](https://6bae761a.ai-vocab-tool.pages.dev)
- Frozen `dist` contains 205 public files plus `_routes.json`. SHA-256 of the manifest formed by sorting relative filenames with Node's default string sort and concatenating `forward/slash/path\0fileSha256\n` is `430d2206a147a3ea23485ee4f8c9897032bfc85a90fc923eb2cb1ad3743bb70d`.
- Rollback target: `0c878df0-d98e-4777-9529-be1d4e4e9ca2`, [0.49.1](https://0c878df0.ai-vocab-tool.pages.dev). Keep the write guard enabled during an asset rollback.

Run from the repository root only after the database handoff. Keep the frozen build in place. Verify the assets against the accepted preview immediately before promotion.

```powershell
$wrangler = Join-Path $env:LOCALAPPDATA 'npm-cache/_npx/0a46806eee71b756/node_modules/wrangler/bin/wrangler.js'
$runtime = (git rev-parse --verify 'cc77c1c^{commit}').Trim()
git diff --exit-code $runtime -- api functions pages-routes.json wrangler.toml
if ($LASTEXITCODE -ne 0) { throw 'The Functions or routes differ from the accepted preview.' }
node -e 'const fs=require("fs"),p=require("path"),c=require("crypto");const h=c.createHash("sha256");for(const f of fs.readdirSync("dist",{recursive:true}).filter(f=>fs.statSync(p.join("dist",f)).isFile()).sort())h.update(f.split(p.sep).join("/")+"\0"+c.createHash("sha256").update(fs.readFileSync(p.join("dist",f))).digest("hex")+"\n");if(h.digest("hex")!=="430d2206a147a3ea23485ee4f8c9897032bfc85a90fc923eb2cb1ad3743bb70d")throw Error("Frozen build changed")'
if ($LASTEXITCODE -ne 0) { throw 'The local frozen build has changed.' }
node --use-env-proxy scripts/check-release-resources.cjs https://6bae761a.ai-vocab-tool.pages.dev
if ($LASTEXITCODE -ne 0) { throw 'The preview or local build differs from the accepted release.' }
node --use-env-proxy $wrangler pages deploy dist --project-name ai-vocab-tool --branch main --commit-hash $runtime
if ($LASTEXITCODE -ne 0) { throw 'Production deploy failed. Keep the database guard in place.' }
node --use-env-proxy scripts/check-release-resources.cjs https://ai-vocab-tool.pages.dev
if ($LASTEXITCODE -ne 0) { throw 'Production release verification failed.' }
```

Record the immutable production URL and confirm its version label. The verifier checks 205 byte-identical static resources, anonymous 401 on sync, Anki, sources and media-v2, and 405 on legacy media. These checks do not substitute for the two physical devices' authenticated sync diagnostics.

## Production release, 2026-11-30

- The database operator verified private snapshot recovery for the six current sync rows and confirmed the guarded RPC, authenticated-only execution, and enabled write trigger. The production PostgREST check rejected anonymous RPC access with HTTP 401 / SQLSTATE 42501.
- Frozen runtime `cc77c1c` promoted to [Cloudflare Pages production](https://df65fb5a.ai-vocab-tool.pages.dev). The verifier confirmed v0.49.2 and byte-identical SHA-256 for all 205 public resources on the [canonical site](https://ai-vocab-tool.pages.dev). Anonymous sync, Anki, sources and media-v2 requests returned 401; the legacy media route returned 405 as expected.
- The model gateway returned 401 anonymously, 204 for the Chatbox preflight with the matching allowed origin, and 200 for the existing pairing's model list, which included `claude-sonnet-5-5`. This did not submit a generation request.
- No production learning records were test-written. Physical iPhone and iPad sync is pending; compare the devices' redacted diagnostics if their records still differ. The pinned Pages rollback target remains `0c878df0-d98e-4777-9529-be1d4e4e9ca2`; keep the database guard enabled on asset rollback.
