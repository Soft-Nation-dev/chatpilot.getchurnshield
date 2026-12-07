# Group 7 — Buyer Finder and legacy Leads

Partial, CI pending. Commits d8fcd6a and d8d5e38 enforce one recipient per candidate under the existing advisory transaction lock, including previous allocations to companies no longer eligible. Regression test added. Existing duplicate allocations are not modified. Shadow allocations count toward exclusivity pending owner review. Cold outreach remains disabled. Scan recovery, opt-out, provenance and cross-candidate deduplication remain open.
