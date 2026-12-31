import { expect, test } from "bun:test";
import workflowBuilder from "../services/workflow-builder";
import { operationRequest } from "./operation-request";

const call = (path: string, input: unknown) => operationRequest(workflowBuilder, path, "POST", input);

test("release tags a commit and resolves resources only for deployed workflows", async () => {
	const created = await call("/workflow", { name: "Release lookup" });
	const rid = created.workflowMetadata.rid;
	const released = await call(`/workflow/release/${rid}`, { version: "1.2.3", branch: { type: "main" } });
	expect(released.release.version).toBe("1.2.3");
	const mapped = await call("/workflow/release/resources", { queries: [{ resource: { type: "workflow", workflow: rid } }, { resource: { type: "workflow", workflow: "missing" } }] });
	expect(mapped.mappings).toEqual([{ workflowRid: rid, version: "1.2.3", commitHash: released.release.commitHash }]);
	const read = await operationRequest(workflowBuilder, `/workflow/${rid}/commit/${released.release.commitHash}/metadata`);
	expect(read.data.tag).toBe("1.2.3");
});
