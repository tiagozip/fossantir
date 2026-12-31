# retention

no backend path of its own. the retention-app (`/workspace/retention-app/`, shell `server/shells/retention-app.html`) talks only to the graphql gateway, so everything lives in [../../server/lib/retention.ts](../../server/lib/retention.ts) and is wired into [../../server/services/graphql-gateway.ts](../../server/services/graphql-gateway.ts).

## what the client reads

`NamespacePageQuery(namespaceRid)` reads `resourceMetadata.namespace.retentionPolicies { policies, canEditRetentionPolicies }`, `namespace.dataLifetimeRetentionPolicies`, `jobTypes` and `transformTypes`. the page crashed with "Something went wrong" while `retentionPolicies` was an array, because it destructures `.policies` and calls `.filter` on it. the space picker lists the home folder and every project, and opening a project namespace such as `ri.compass.main.folder.proj-demo` renders the policy tables (checked 2026-11-26).

`namespace.dataLifetimeRetentionPolicies` returns one default `DataLifetimeRetentionPolicy` with the current dataset rids in `appliedDatasets(pageSize: 100)` and `LineageAwareDataLifetimeRetentionPolicy_Inherited`, so the Custom policies tab has a concrete data-lifetime row. the bundle renders those policies, but exposes no creation, edit, dry-run, or scheduling mutation for them.

the page splits `policies` by typename:

- `RetentionPolicy_Legacy` with a `LegacyRetentionPolicyOrigin_Default` origin: "Recommended policies" (system policies, read only). two are seeded: delete aborted transactions, and delete transactions not reachable from any branch.
- `RetentionPolicy_Legacy` with any other origin: legacy policies from a repository file. none exist here, and the repository-backed migration flow is not implemented.
- `RetentionPolicy_Namespace`: "Custom policies", created in the ui.

a custom policy has `id`, `name`, `description`, `state` (`ACTIVE` or `INACTIVE`), `legacyPolicyMigratedFrom`, and `policy` of typename `TypeSpecificRetentionPolicy_Dataset` with `datasetSelectors`, `transactionSelectors` and `specialBehaviors`.

selectors, as sent by the client in the create and update input (`{all:true}`, `{isOlderThan:{durationInHours}}`, and so on) and as returned (`RetentionDatasetSelector_*`, `RetentionTransactionSelector_*`):

- dataset: `all`, `inDatasets`, `inResources`, `isDerived`, `latestTransactionOlderThan`, `inTrash`, `isTransforms`.
- transaction: `isNotInBranch`, `isOnlyInBranches`, `isDerived`, `isOlderThan`, `isOnlyInViewsOlderThan`, `noFilesInActiveView`, `transactionCount`, `viewCount`, `hasBeenProjected`.
- special behavior: `allowDeletingFromLatestView`.

## changes go through approvals

the page never writes a policy directly. "Create change approval request", the edit form and delete all call `createNamespaceRetentionPoliciesChangeRequest(namespaceRid, title, description, policies)` with one `{create}`, `{update}` or `{deletePolicyId}` entry, and then open `approvals-app/task/<rid>` in a new tab. the resolver validates the entries (known namespace, non-blank name, existing id for update and delete) and returns `null` otherwise. it creates an approvals task of type `foundry-retention:policy-v2-change-request` (typename `RetentionPolicyChangeRequest`, `invokeWhenReady`), and nothing is applied yet.

[../../server/services/approvals.ts](../../server/services/approvals.ts) gained a small hook so a service can own a task type: `registerTaskHandler(type, {invoke, subRequest})` and `createTask`. when the last subtask is approved, or the task is invoked by hand, `invoke` applies the change and the task becomes `APPROVED_AND_COMPLETED`. `subRequest` supplies the `RetentionPolicyChangeSubRequest` fields (`changes` as `RetentionPolicyChange_Create`, `_Update` with `currentPolicy`, or `_Delete`, and `namespace`). the creator cannot approve their own request, so a second reviewer is needed. an admin is allowed when no reviewers are listed.

policies are stored in `kv` namespace `retention`, key `policies`. `sweepRetentionPolicies(referenceTime)` is the local executor hook: it applies approved active namespace policies to the shared dataset store for explicit dataset/all/resource/trash dataset selectors and `isOlderThan`, `isNotInBranch` and `noFilesInActiveView` transaction selectors. it removes matching non-latest transactions and their files. latest committed transactions are kept unless the policy includes `allowDeletingFromLatestView`.

## enforcement

[../../server/services/fossantir-retention.ts](../../server/services/fossantir-retention.ts) runs `sweepRetentionPolicies` every `FOSSANTIR_RETENTION_SWEEP_MINUTES` minutes (default 60, `0` disables). it only acts on policies that went through an approved change request and are `ACTIVE`. a sweep that removes transactions writes a `retention.sweep` audit entry.

`POST /fossantir/api/retention/sweep` (admin only) runs a sweep now. body: `{"dryRun": true}` lists what would be removed without changing anything, `{"referenceTime": "<iso date>"}` evaluates durations against that time. it answers `{dryRun, removedTransactions}`. covered by `server/test/retention.test.ts`.

## checked in a browser

home page renders both tables, "New custom policy" opens the editor, adding dataset and transaction conditions works, the approval request is created, approving it as a second user makes the policy appear in the custom table with the right selectors, editing changes the duration, and delete removes it after approval. no page errors.

## not implemented

- the retention app has no screen for running or scheduling a sweep, so the sweep is driven by the timer and the admin endpoint below, not by the client.
- data lifetime policies are read-only inferred rows. the captured retention-app bundle has no mutation contract for creating, editing, scheduling, or dry-running them.
- legacy policies from repository files and the migrate flow are still not implemented. the client side is known: the repository origins are `LegacyRetentionPolicyOrigin_Global` and `LegacyRetentionPolicyOrigin_Namespace`, each with `repositoryRid` and a `repository` of type `StemmaRepository`. `UseLegacyPolicyRepositoryFileContentsQuery($repositoryRid, $path)` reads `resourceMetadata(rid).resource` as a `StemmaRepository`, then `defaultBranch.commit.file(path).contents`, and the authoring link for a global policy uses the policy name as the path on the default branch. what is missing is any producer: no callsite, captured response or mutation registers a legacy repository policy, and nothing shows the contents format of the policy file. any record served here would be invented, so the read path stays unwired until that evidence turns up.
- the approvals page still cannot show the retention policy diff server-side. the retention task request and `RetentionPolicyChangeSubRequest` payload exist, but the details page never renders them in this corpus because the per-subtask viewer lives in a missing lazy chunk. see [../apps/approvals-app.md](../apps/approvals-app.md).
