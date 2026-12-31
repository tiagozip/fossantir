# logic diff

`POST /ai-fde/api/logic/diff/compute` compares snapshots from the existing Eddie logic store using `logicRid`, `leftVersionId` and `rightVersionId`. `POST /ai-fde/api/logic/diff/compute-for-snapshots` compares `leftSnapshots` and `rightSnapshots`, the shape used by the unmodified client's comparison view. Both are also available under `/eddie/api`.

Responses contain `{diff:{functionChanges,testChanges,displayChanges,configurationChanges,resourceChanges}}`. Change variants distinguish added, deleted and modified entries and include the identifiers and before/after values. Function changes include transform and output changes. The fine-grained transform modification vocabulary is incomplete: modified transforms currently retain before/after values without individual argument modifications.

`server/test/logic-diff.test.ts` asserts an added function in both persisted versions and unsaved snapshots, and an empty diff for identical snapshots. The tracer records Eddie shared memory for version comparison and compute for snapshot comparison.
