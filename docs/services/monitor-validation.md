# monitor validation

`MonitorValidationService` uses `/object-sentinel/api/validation/v0`. `POST /validate-create` computes name validation errors from its body. `PUT /{monitorRid}/validate-update` first requires an existing monitor in the persistent registry and computes the same input-dependent validation errors. Results include `errors`, `warnings`, and `projectScopeIssues`; warnings and project-scope evaluation are not yet implemented.

`server/test/ops-089-monitor-validation.test.ts` creates a monitor and verifies valid and invalid requests on both operations. Traces record compute for create and memory/compute for update. No captured response body exists; these response fields are inferred from the existing client contract.
