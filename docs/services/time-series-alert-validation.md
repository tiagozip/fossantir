# time series alert management

`TimeSeriesAlertManagementService` is mounted under `/object-sentinel/api/time-series/alert/v0`. The bundle identifies the endpoint and methods, shows the replay request and the v3 validation union, and specifies octet-stream transfer for v2. No matching response capture was available.

- `monitor/patch` creates a version in the existing sentinel registry; `group/remove` detaches the monitor in the registry and removes its JSON instances without deleting the monitor or its history.
- JSON instance updates (v1 and v3) upsert `templateInstances` by `instanceId` within a `logicVersion`. A newer version starts a snapshot, and stale updates are rejected. Reads can filter by `monitorRids` and paginate. Mark-complete records completion for the matching version. This JSON schema is a local convention where the bundle only exposes a delegate.
- v2 stores and returns the octet-stream snapshot byte for byte, using the logic version from the update path. It does not decode v2 into JSON instances or edit individual instances inside a binary snapshot.
- Replay uses the existing sentinel evaluator and point store. It evaluates the monitor's current object set at historical sample times within the requested window; reset mode clears the monitor's active-condition baseline, not downstream datasets. It does not reconstruct historical object-set membership or emit evaluations at times with no samples.
- Validation v1/v2/v3 checks the existing monitor engine's inline condition model, object-set references, finite thresholds, operators and positive windows. Responses use the success/errors union with located reasons.

`server/test/time-series-alert-management.test.ts` exercises all 13 operations through router dispatch, including octet-stream content handling and version headers. The traced run records postgres work for registry, replay and template operations and shared object-set memory plus input-dependent compute for validation. The operation inventory's unresolved endpoint entries are stale; the live base is `objectSentinelApi`.
