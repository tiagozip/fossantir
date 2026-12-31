# enrollment-resources

`server/services/enrollment-resources.ts` backs `EnrollmentsResourcesService` under `/resource-policy-manager/api/enrollment-resources`.

## Endpoints

- `GET /resource-policy-manager/api/enrollment-resources/{enrollmentRid}/queues/limits`: returns `{ limit }` from the `enrollment-queue-limits` KV namespace (or `{ limit: null }` when unset).
- `PUT /resource-policy-manager/api/enrollment-resources/{enrollmentRid}/queues/limits`: validates and stores `{ limit }` (`resourceQueuesLimit`, `resourceQueuesGpuLimit`, `resourceQueuesPermitLimit`, `resourceQueuesTypedGpuLimits`) per enrollment RID.

`server/test/enrollment-resources.test.ts` checks enrollment isolation, write/read and replacement round-trips, and that an invalid payload leaves stored limits unchanged. An isolated traced run reverified that both operations successfully read or write Postgres; the bundle resolves them to `resourcePolicyManagerApi` even though the older operation inventory marks their endpoint unresolved.
