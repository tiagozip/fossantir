# time series alert management verification

`TimeSeriesAlertManagementService` uses `/object-sentinel/api/time-series/alert/v0`, not a separate time-series endpoint. [The contract and local semantics](time-series-alert-validation.md) describe all 13 operations: monitor patch, group removal, replay, three instance reads, four instance writes/completion, and three validation versions.

The r15 targeted run of `server/test/time-series-alert-management.test.ts` exercises all 13 through router dispatch. Registry, replay and instance calls record postgres state; validation records shared object-set memory and input-dependent compute. The tests check filtered instance contents, version and completion metadata, invalid pagination, byte-preserving v2 storage, monitor detachment and historical threshold crossings.

These handlers and tests were already present in the baseline despite the unresolved operation inventory. The verification adds assertions rather than duplicating storage or changing the client contract. No matching API response capture exists locally; JSON instance fields remain the documented local convention. Re-score the unresolved inventory against the existing `objectSentinelApi` base.

Changing a monitor or replaying it needs the same ownership as the object-sentinel registry. Template instances follow the monitors whose `monitorGroupRid` names the group: any readable monitor lets a user read them, and writing needs ownership of all of them. A group without monitors belongs to the user who first wrote it.
