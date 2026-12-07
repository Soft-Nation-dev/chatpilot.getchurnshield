# Group 5 — Property Vault, PDF ingestion and media

Status: partial; CI pending; not merged or deployed.

Commits: a0ff1ad, 81f283f.

Use the exact ordered extraction image array when saving listings; reject invalid page-local indices and avoid speculative metadata matching. Text-only extraction leaves images unassigned. Removed blanket clearing of existing image mappings; full manual-edit provenance remains open. Missing numeric facts stay null. Regression tests cover ambiguous associations and null numeric fields.

Remaining: mixed PDF fixtures, complete page coverage, failure status, durable idempotency, manual-edit provenance, upload limits, private/public lifecycle and orphan integrity. No migration or production operations performed. CI must validate this checkpoint before release.
