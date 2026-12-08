# Group 5 — Property Vault, PDF ingestion and media

Status: partial; CI pending; not merged or deployed.

Commits: a0ff1ad, 81f283f.

Use the exact ordered extraction image array when saving listings; reject invalid page-local indices and avoid speculative metadata matching. Text-only extraction leaves images unassigned. Removed blanket clearing of existing image mappings; full manual-edit provenance remains open. Missing numeric facts stay null. Regression tests cover ambiguous associations and null numeric fields. Added explicit PDF extraction states (`pending`, `processing`, `completed`, `failed`), persisted bounded failure messages, and changed PDFs with neither text nor rendered/embedded page images from false-success to failed. Reindex resets status. Media Library now displays extraction status and failure detail. PDF render/OCR already caps processing at 20 pages, with bounded download and per-tool timeouts.

Remaining: mixed PDF fixtures, durable idempotency, manual-edit provenance audit, processing-wide timeout and resource limits, private/public lifecycle, and orphan cleanup/integrity. No migration or production operations performed. CI must validate this checkpoint before release.

Manual property updates now record their provenance. PDF matching preserves recognized manually created or edited listings, and automatic reconciliation skips those rows. Conditional writes also protect a newly edited row if a person edits during reconciliation. Historical edits to previously imported listings cannot be reconstructed from an updated timestamp alone.
