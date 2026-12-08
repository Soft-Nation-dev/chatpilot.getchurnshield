# Group 6 — AI conversation and automation

Partial, CI pending. Commit 1fff814 corrects follow-up counts for blocked, empty-history and suppressed messages. This counts completed send calls, not confirmed WhatsApp delivery. Provider routing already tracks completed tool results, but ambiguous tool failures, budgets, grounding, takeover and opt-out require further review. Regression coverage pending.


## Tool execution deduplication checkpoint

Commits `aaf1764`, `f4a42ad` and `9700775` add a per-generation cache keyed by tool name and canonical JSON argument hash. Concurrent/repeated identical calls share one promise and one recorded result. Rejected promises remain cached for the remainder of that turn because an external side effect may have succeeded before an ambiguous failure. Provider failover continues to expose only the read-only-search-to-media-send path. Queue/job retries across separate turns still require durable action idempotency.

Canonicalized JSON object key order recursively for tool deduplication; arrays retain their order. The regression uses reordered nested arguments. Removed logging of chat histories, prompts, generated customer replies and customer/company phone numbers in the reply processor and AI Google service. Durable cross-job action identity still needs an inbound-message-scoped journal and reconciliation of ambiguous external outcomes.

Live AI replies now carry the latest persisted inbound message ID to booking, cancellation and property-media tools. A unique database receipt reserves each canonical tool call before external execution; a subsequent worker reuses its encrypted result. Interrupted calls with no recorded result stay pending to prevent an automatic duplicate. Provider reconciliation and end-to-end delivery verification remain open.
