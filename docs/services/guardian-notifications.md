# Guardian notifications

`POST /notifications/subscribe` and `/notifications/unsubscribe` take a repository RID as a JSON string. They persist or remove a per-user subscription in postgres. The Guardian client normally uses `guardianApi`; these operations are also routed under `/ai-fde/api` as listed in the operation inventory. `isSubscribed` exposes the stored state for consumers; delivery of repository events is not yet wired.

The subscription test verifies that unsubscribe removes only the caller's persisted subscription, leaves another caller's subscription intact, and cleans up both users' records. The traced unsubscribe call records Postgres work.
