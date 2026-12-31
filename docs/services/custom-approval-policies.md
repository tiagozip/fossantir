# Custom approval policies

`CustomApprovalPoliciesService` under `/control-panel/api/custom-approval-policies` manages enrollment-scoped approval policies backed by the shared approvals policy store.

- `GET /custom-approval-policies/{enrollmentRid}` and `POST /custom-approval-policies/{enrollmentRid}` list and create active task policies for the enrollment.
- `PUT /custom-approval-policies/enrollment/{enrollmentRid}/policy/{policyRid}` and `DELETE /custom-approval-policies/enrollment/{enrollmentRid}/policy/{policyRid}` update a policy's approval requirements or deactivate it.
- `PUT /custom-approval-policies/enrollment/{enrollmentRid}/set-self-approval-policy` and `PUT /custom-approval-policies/enrollment/{enrollmentRid}/get-self-approval-policies` persist per-subtask self-approval settings in PostgreSQL and apply `contributorsCanApprove` to matching enrollment policies.

Request and response shapes are inferred from the Control Panel approval policy client.

The test dispatches through the router and checks the kv row for self-approval settings, enrollment isolation of list and update, and a reload of the stored policy after update. Changing self-approval after policy creation updates the existing policy without losing its approvers; deletion removes it from active listings without removing the enrollment's self-approval setting. All six requested operations produce successful PostgreSQL traces.

Only policies with an `enrollmentRid` context can be listed or modified through these routes, even when a generic resource policy references the same RID.
