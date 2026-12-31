# Inference ledger

`/foundry-ml-live/api/ledger/liveDeployment/{liveRid}` manages one history dataset per live deployment. `createAndSet` takes `ledgerName`, `parentFolderRid`, and `securityMarkings` and returns `{bufferDatasetRid, enabled}` as consumed by the client. `details` returns that association, or `null` if none is set. `disable` and `enable` pause and resume recording; `remove` detaches the ledger without deleting the dataset.

The history uses the existing catalog store. Each recorded prediction request commits a JSON Lines file on `master` containing the timestamp, deployment RID and JSON-serialized inputs and outputs. The dataset carries the requested security markings and inherits folder permissions. No captured response bodies were available; the empty-state and mutation responses are local conventions.
