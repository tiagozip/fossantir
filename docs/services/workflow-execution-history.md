
# WorkflowExecutionHistoryService

The logs endpoint reads a recorded workflow execution by execution id, logic execution id, or trace id. It reports trigger start and completion or recorded failure details. `execution-details` resolves a recorded execution's `logicExecutionId` from its trace id, and `latest-object-runs` returns the newest run per object Rid for a trigger since `startTime`. It does not fetch external worker logs.
