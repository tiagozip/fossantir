# monitor metrics

`server/services/monitor-metrics.ts` handles the eight `MonitorMetrics` operations under `/ai-fde/api/monitorMetrics`, reusing object-sentinel's persisted monitor and event maps. No captured responses exist.

The bundle contract names running monitors for an object type, evaluation information by monitor rid and branch, dependent automations, upstream/downstream automation event triggers, aggregate bucketed telemetry, telemetry sessions and effect trace data. The exact bodies are inferred. Local dependency edges are discovered by traversing monitor logic and metadata for `monitorRid` or `automationRid` references. Directional requests filter those edges by the requested monitor rids. Running monitors are published, not disabled and reference the requested object type in their logic.

Evaluation information and telemetry sessions derive counts and latest events from persisted history. Bucketed telemetry validates the interval, groups event timestamps by caller-selected millisecond width and computes event and failure counts. Trace data converts persisted effect executions into stable execution ids and trace metadata containing status, timing, inputs, output and error. Every result changes with monitor state or request filters.

`server/test/monitor-metrics.test.ts` creates upstream and dependent monitors, persists a failed effect execution, verifies running-object-type filters and all three dependency operations, then asserts branch-specific evaluation information, bucketed failure telemetry, session state and trace metadata. Tracer output reports shared object-sentinel memory or input-dependent compute for every operation.
