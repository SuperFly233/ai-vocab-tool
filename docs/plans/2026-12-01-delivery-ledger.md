# Lexi delivery ledger

Baseline: v0.49.5. Subsequent numbers are assigned by accepted scope, not by old milestone names. Previous plans and evidence stay intact. Bridge uses its own release cycle.

| Workstream | Status | Evidence and next acceptance |
| --- | --- | --- |
| Batch intake to learning | v0.50.0 candidate | Use the continuous processing browser suite and real-channel smoke test; do not count deployment before production verification. |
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
