# ValueMetricsService

Service file: `server/services/value-metrics.ts`. Prefix: `/usage-aggregator/api/metric-widgets/enrollment` (`usageAggregatorApi`).

Implements the Resource Management metric widgets API:

- `POST /metric-widgets/enrollment/{enrollment}/set-widgets`: validates widget positions and configuration, enforces `edit-metric-widgets` enrollment permission, and persists ordered widgets per `(enrollment, scope)` in `kv` (`value-metric-widgets`).
- `POST /metric-widgets/enrollment/{enrollment}/get-widgets`: enforces `view-metric-widgets` permission, checks `usageAccountRid` membership (`UsageAggregator:UsageAccountNotFoundInEnrollment`), and returns `{ metricWidgets }`.
- `DELETE /metric-widgets/enrollment/{enrollment}/delete-widget`: deletes the widget at `position` and compacts remaining positions. An absent position is a no-op.
- `POST /metric-widgets/enrollment/{enrollment}/get-value`: computes `{ value: { type: "safeLongValue", safeLongValue } }` from live state for `typeCompassResourceCount`, `typeOntologyResourceCount` (including optional 30-day `datePropertyRid` filtering), `typeOntologyObjectTypeInteractionCount` (30-day `audit_log` and `action_records` counts), and `typeUserCount` (`ALL_USERS` and 30-day `ACTIVE_USERS`), scoped to the enrollment or usage account's assigned projects.

`server/test/value-metrics.test.ts` exercises widget persistence, scope isolation, reindexing on delete, permission checks and live value calculation across all four metric types, both directly and through `router.dispatch`. The tests also read `value-metric-widgets` rows after set and delete, verify that out-of-order widgets are sorted, duplicate positions leave storage unchanged, and deleting a missing position does not reindex stored widgets. The extractor explicitly binds all four operations to `usageAggregatorApi`.
