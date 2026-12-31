# Data health checks and check state

`ChecksService` and `CheckStateService` use `/data-health/api`; they share the existing data-health store, not the code repository check store. See [data-health.md](../data/data-health.md) for evaluation and response contracts.

`server/test/data-health-operations.test.ts` creates two checks using POST `/checks/v2/bulk`, retrieves their saved configurations with POST `/checks/v2/bulk/get`, and filters one by GET `/checks/v2/by-schedule/{scheduleRid}`. The tracer reports PostgreSQL writes and shared service-state reads.

`server/test/check-state.test.ts` verifies POST `/checks/state/snooze-history`: snooze and unsnooze append durable tagged events; `checkRids` and `startExclusive` restrict the result. Unknown check ids return empty histories. Traced calls read PostgreSQL. The r13 test invokes the public router rather than the service directly, proving that the previously unresolved operation is reachable at `/data-health/api/checks/state/snooze-history`. No captured bodies exist for these operations.
