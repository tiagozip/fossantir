# Monitoring service v2

`MonitoringServiceV2` uses `/data-health/api`. Enrollment-level view creation, selection and edits share the existing data-health state and Compass resources. Deleting a view removes its rules and subscriptions and detaches any check groups without deleting those groups.

Default action add/remove persists actions by view and severity. The local Apollo receiver listing is derived from the receivers referenced by those actions, not an external Apollo deployment. The single and batch target queries filter persisted rules by their evaluated dataset targets; batch removal deletes the requested rules without affecting unrelated rules.

`server/test/monitoring-v2.test.ts` exercises all ten operations in this batch through the router, including readback, receiver list changes, target matching and cleanup.

`updateAttribution` on a rule names the last person who edited it and when, and the monitor table sorts by it. Rules looked up by target leave out monitoring views the caller cannot open.
