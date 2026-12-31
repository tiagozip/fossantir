# pipeline approval policy

`PipelineApprovalPolicyService` uses `/eddie/api`; `/ai-fde/api` delegates the same policy routes to the existing Eddie pipeline store.

- `POST /{pipelineRid}/approval-policy` stores `{policy, policyRidAndVersion?}` in the existing `eddie/pipeline-state` Postgres KV record. The response includes the saved policy and its incrementing version. Stale versions return 409. GET reads the same policy.
- `POST /{pipelineRid}/approval-policy/test-policy-migration` is a read-only preview. It compares the supplied version with the stored policy, reports `valid` or `invalid`, derives whether approvals are required from the target policy type, and lists open proposals affected by migration. It never changes the policy or proposals.

Policy variants observed in the client are `none`, `editors`, and `custom`. The migration response is inferred because no captured body or frontend invocation with an asserted response is present. This is local policy storage and migration preview, not enforcement of proposal merge approvals.

`server/test/pipeline-approval-policy.test.ts` verifies persistence, read-back, versions, stale writes and non-mutating previews. The tracer shows Postgres writes for policy changes and shared pipeline memory reads for previews.
