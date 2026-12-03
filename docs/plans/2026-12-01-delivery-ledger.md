# Lexi delivery ledger

Baseline: v0.49.5. Subsequent numbers are assigned by accepted scope, not by old milestone names. Previous plans and evidence stay intact. Bridge uses its own release cycle.

| Workstream | Status | Evidence and next acceptance |
| --- | --- | --- |
| Batch intake to learning | v0.50.0 released | Browser and real-channel evidence below. Physical iPhone/iPad photo-picker and the user's original backlog remain unverified. |
| Legacy history, settings and sync outbox | Partial | Quota recovery, diagnostics and guarded server writes shipped in v0.49.0-v0.49.3. Complete transactional per-account migration and exact read-back before removing legacy copies. |
| Cross-device scene and media sync | Pending physical verification | Prior audit restored one exact asset and left 37 without sufficient cloud bytes. Recount before calling them still missing, recover from source devices, then compare redacted iPhone/iPad/Mac diagnostics. Never clear site data as a repair. |
| Contextual review | Local FSRS released | v0.47 and the independent learning page are live. Cloud state/event sync is gated; prove safe migration, offline replay, concurrent scoring and protected Undo before enabling it. |
| Sources and Teyvat | Catalog released; corpus not accepted | Reuse v0.45 source hierarchy and confirmed aliases. Complete and validate independently searchable incremental corpus, coverage and ambiguous matches before claiming production coverage. |
| Duplicate consolidation | Not delivered | Preview each group and resolve conflicts; preserve versions, references, deletion protection and guarded Undo. |
| Editing and Bridge | Browser features released; Windows fallback pending | Manual web editing and AI crop suggestions exist. Heavy Windows media component and actual device playback are separate gates, as are physical exercise use and Anki's own sync. |
| Real legacy-entry supplementation | Pending quality check | Reviewed new versions and recoverable drafts are live; validate actual provider output without overwriting private originals. |

## v0.50.0 design decisions

[Desktop and mobile reference](../design/batch-intake050-reference.png): preserve the existing navigation and list rows; carry over only the hierarchy of separate import actions, a short batch confirmation, and progress directly above the list. Desktop gains a folder picker. Do not reproduce the reference's invented navigation, status or provider. Use the existing source directory and study page.

- New batches are browser-local. Approval is scoped to at most 100 rows with a recorded profile and call budget; progress crosses 20-row boundaries without additional prompts. Paid automatic requests are spaced at least 30 seconds apart. Successful old results require no provider calls.
- A missing receipt is not a failed request that can be freely replayed. Persist paid-request reservation before transport. Preserve ambiguous receipts, reuse successful analysis, and explicitly resume only safe work. Manual retry remains in the original analysis record.
- Keep the filename, relative directory and exact EXIF capture timestamp when an offset is present. File modification time is not relabeled as capture time. Converted HEIC/AVIF have locally retained original bytes and a downloadable original separate from the compatible JPEG used by existing scenes.
- Evidence-gate optional auto lookup. Model guesses and directory names alone are not evidence. No auto-enrollment, production database migration or Bridge dependency.

## Reusable gate

For meaningful UX changes: generate and inspect a reference, document decisions, implement, preview independently, compare real screenshots at five breakpoints in both themes, then verify storage and failure scenarios. Keep synthetic workflow, real provider quality, and physical-device verification separate. Deploy to Cloudflare only after applicable gates pass. Record runtime commit, immutable preview and production URL, auth, asset hashes and rollback target. Do not push unrelated accumulated commits merely to publish one change.

## Release evidence, 2026-12-02

- Runtime `cc41dcc`. [Accepted preview](https://52fb5f35.ai-vocab-tool.pages.dev) and [immutable production](https://2fdfd3c2.ai-vocab-tool.pages.dev) both matched the frozen build. The [canonical site](https://ai-vocab-tool.pages.dev/processing) serves v0.50.0, all 207 public resources matched SHA-256, and anonymous sync, Anki, source and media-v2 requests returned 401. Legacy media remains 405. Rollback target: [v0.49.5](https://d88f0648.ai-vocab-tool.pages.dev); keep the database write guard in place.
- Verified 101-file folder intake, authorization capped at 100, 20/21 group transition, partial import protection, ambiguous OCR, 30-second cooldown, explicit restart and learnable output. Inspected [mobile](../reports/v0500-mobile.png) and [desktop](../reports/v0500-desktop.png) screenshots. Slow recovery, interrupted lookup recovery, lookup task data and shared control-motion checks passed.
- Two real requests on the existing Black and White multi-device gateway (synthetic capability probe and one synthetic bilingual screenshot) returned 200; the recognized dialogue saved and appeared in the isolated study selector. User materials and production learning records were not used. No database migration or Bridge replacement.

## v0.51.0 candidate: processing workspace

- [Desktop/mobile reference](../design/processing-status051-reference.png): use compact, content-width status labels on desktop, a single filter toolbar, and direct row actions. Retain the real app shell; do not copy invented UI or redistribute the tabs across the available width.
- The inbox groups receipts by next action. Reviewing an already saved result removes only its receipt from the inbox. Saved scenes and image bytes remain, and the receipt can be restored from the overflow menu. Unsaved results can be collected without another model request. Batch source and study actions are scoped by scene identity, with no automatic enrollment.
- Chromium verification covered 320, 390, 768, 1024, 1440 and 1880 px in both themes. Tested bulk and single review, refresh, restore, original bytes, scoped navigation, and quiet desktop alignment. Continuous/slow retry and interrupted-query tests used synthetic responses. [Wide desktop](../reports/v051-processing-desktop.png) and [mobile](../reports/v051-processing-mobile.png) are screenshots of the actual application.
- Candidate only. Production remains on v0.50.0; transactional legacy migration, device media recovery, and cross-device FSRS are not accepted or enabled by this change.

## v0.51.0 candidate: recovery and review safeguards

- An unsuccessful local sync commit keeps merged history and deletion markers together in an account-scoped IndexedDB checkpoint, verifies exact read-back, and deduplicates identical failures. It neither uploads the failed merge nor copies credentials. The same account can export it from Sync Diagnostics and explicitly merge it on another device after a checksum, account and change-count check. Existing legacy data remains intact when storage or verification fails. [Mobile confirmation](../reports/v051-recovery-transfer.png).
- Explicit media retry now checks chunk presence even when the manifest exists, via the current authenticated Data API path and account row filter ([Supabase Data API security](https://supabase.com/docs/guides/api/securing-your-api)). The source device verifies its original and sends only missing chunks. Idle/list views make no new requests, and the receiving device still validates bytes after download.
- Offline memory sync serializes requests per account across browser tabs. A conflict holds dependent ratings on that target, without blocking unrelated targets. A late failure cannot mark an acknowledged rating unsynced. Existing local backup events are verified by deterministic FSRS replay with content revision gaps and Undo before any restore.
- Evidence: general project checks; simultaneous synthetic browser commits to isolated PostgreSQL; 390/1440 browser quota tests; recovery export/merge across two browser contexts; media endpoint, request budget and idle checks; overlay checks; fixed-clock scheduler, database events and journal tests. Production DB, provider credentials, physical devices and private records were not changed. Full account-wise migration of active writes, cloud enrollment of existing local FSRS records, production/physical-device acceptance remain open.

## v0.51.0 candidate: account migration receipt

- Sync Diagnostics has an explicit review and claim step. The unmarked browser legacy store is never copied into a named account by this action without confirmation. A single IndexedDB transaction records the owner and stages history, deletion markers, scene metadata and allowlisted preferences. It verifies the exact serialized payload after commit. Browser originals, model profiles and media bytes are not moved or removed.
- A different signed-in account cannot claim the same legacy store, merge it through sync or upload its assets once the ownership receipt exists. A failed transaction does not establish ownership. A stale acknowledgement cannot clear a newer sync marker after a previous clear or reset.
- [Mobile migration receipt](../reports/v051-account-migration.png) and `npm run check:account-migration` cover cancel, changes during confirmation, concurrent claims, quota failure between writes, refresh, exclusion of credentials and blocked mismatched sync. This is the staging step, not the cutover of day-to-day reads and writes; the latter still needs full mutation/outbox migration and device acceptance.
- The claim transaction also initializes an account-scoped working store. Revision-checked writes update content and a persistent outbox together; old acknowledgements do not clear newer changes. The rollback checkpoint remains immutable. The production interaction handlers and network uploader are not yet wired to this working store.

## v0.51.0 candidate preview

- Candidate runtime `d88747a` was pushed to `release/lexi-0.51.0-candidate`. [Cloudflare preview](https://ef8278ca.ai-vocab-tool.pages.dev/processing) is separate from the official URL. All 209 public file hashes matched; anonymous sync, memory and media-v2 returned 401; legacy media remains 405. The actual preview passed the 390 px light/dark processing status, review, reload, restore and retained-media checks.
- Production and its database were untouched. No switch of the primary browser writes, public memory activation, migration of existing FSRS state, or physical-device acceptance is asserted.

## v0.51.0 candidate: existing FSRS history transfer

- The learning page offers an explicit import of previously recorded scene-target ratings when both cloud memory and the verified import capability are enabled. It skips identical remote records, preserves different remote states, checks the scene fingerprint again before upload, and does not remove or replace the local ledger.
- The browser and server independently replay FSRS from the first recorded card, including reverted grades and gaps for pause/content edits. The service inserts state, historical events, and idempotency receipts as one transaction per target. A collision or newer cloud state cannot partially apply an import.
- Tested with Edge from cancel/confirm through reading the old rating in a separate browser, PGlite, and native PostgreSQL/PostgREST with distinct connections and service-only RPC privilege ([Supabase function privilege guidance](https://supabase.com/docs/guides/database/functions#function-privileges)). History-only and unsupported timeline lengths stay local. [Confirmation screenshot](../reports/v051-memory-import.png).
- Source `e7996c4` was pushed to `release/lexi-0.51.0-candidate` and [deployed in preview](https://78c03f40.ai-vocab-tool.pages.dev/study). All 209 published hashes matched. The anonymous import returned 401 on both preview and production, and both report cloud memory disabled.
- Additive production migration `lexi_memory_v1_and_verified_history_import` installed. Production catalog shows RLS enabled for all four tables, zero states and events, and EXECUTE granted only to the service role among the application roles checked. Cloudflare production has no `MEMORY_SERVICE_KEY`. Neither memory flag was enabled and the website production deployment was not replaced. No personal records were imported.

## v0.51.0 partial-scope production release, 2026-12-03

- The user explicitly authorized releasing processing, sync recovery and missing-chunk repair now, with cloud memory and primary storage cutover still disabled. Runtime `4213a80` was pushed to GitHub main. Cloudflare [production](https://21b8fed3.ai-vocab-tool.pages.dev) replaced the previous website build; rollback target is [v0.50.0](https://2fdfd3c2.ai-vocab-tool.pages.dev). No additional database changes.
- The [canonical site](https://ai-vocab-tool.pages.dev/processing) serves v0.51.0. All 209 asset hashes matched, anonymous sync, memory and current media returned 401, legacy media returned 405, and both cloud memory capabilities report disabled.
