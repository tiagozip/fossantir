# Pipeline diff

The snapshot and version diff operations use the Eddie pipeline diff engine. Snapshot requests accept `leftSnapshots` and `rightSnapshots`; version requests accept `left` and `right` version contents. Reviewed changes are keyed by proposal RID, persisted in the Eddie store, and returned by the proposal diff operation. These routes are also exposed on `/ai-fde/api`.
