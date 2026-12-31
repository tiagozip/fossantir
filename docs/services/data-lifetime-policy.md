# Data lifetime policies

All 15 DataLifetimePolicyService operations are implemented under `/ai-fde/api/policy`. Policies and dataset/transaction assignments use the existing PostgreSQL `kv` table. Namespace and dataset access uses the shared authorization helper. Dataset and transaction existence and range ordering come from the existing catalog store.

The retention-app bundle supplies `{namespaceRid, policyName, description?, policy}` and tagged policy unions (`timeToLivePolicy`, `fixedDeletionDatePolicy`, `latestViewOnlyPolicy`, `manualEvaluationPolicy`, `retentionPolicyOverride`). Resource requests contain `datasetRid`; assignment responses contain `policyRid`. Bulk lookup accepts `{policyRids}`; transaction updates accept dataset, policy, earliest and latest transaction RIDs. Namespace availability returns stored policies, and enablement is derived from namespace existence. Reads distinguish explicit dataset assignments from per-transaction overrides; removing a dataset assignment preserves transaction assignments. Deleting a policy removes all its assignments atomically. Transaction ranges must exist in the same branch and are inclusive by start time.

This API manages explicit lifetime policy metadata. It does not execute physical data deletion; the existing namespace retention sweeper is a separate service. No matching captured REST bodies were available, so bulk/range envelopes are local backward-compatible interpretations of the bundle contracts.

`server/test/data-lifetime-policy.test.ts` calls all operations, asserting stored policy edits, namespace filtering, assignments, transaction ranges, removal and deletion. Traced calls report PostgreSQL state for all 15 operations.
