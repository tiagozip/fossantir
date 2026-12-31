import { expect, test } from "bun:test";
import workflowBuilder from "../services/workflow-builder";
import { operationRequest } from "./operation-request";

test("snapshot diff computes additions and deletions from its inputs", async () => {
	const empty = { definition: { triggerAndLogic: [], sharedGroupedTransforms: [], arguments: {} }, display: { nodes: [], watchlists: [] } };
	const populated = { ...empty, definition: { ...empty.definition, triggerAndLogic: [{ logic: { instantiatedTransforms: [{ id: "x", transformId: "literalIdentity", arguments: {} }] } }] } };
	const call = (left: unknown, right: unknown) => operationRequest(workflowBuilder, "/workflow/diff/snapshots", "PUT", { left, right });
	expect((await call(empty, populated)).definitionDiff.instantiatedTransformChanges).toEqual([{ type: "transformAdded", transformAdded: { instantiatedTransformId: "x" } }]);
	expect((await call(populated, empty)).definitionDiff.instantiatedTransformChanges).toEqual([{ type: "transformDeleted", transformDeleted: { instantiatedTransformId: "x" } }]);
	expect((await call(empty, empty)).definitionDiff.instantiatedTransformChanges).toEqual([]);
});
