import { expect, test } from "bun:test";
import { commitToBranch } from "../lib/code-repo";
import type { Service } from "../router";
import stemma from "../services/stemma";
import { agentStatus, deployAgent, nativeAgentStatus, nativeDeployAgent } from "../services/transforms-agents";

const call = async (service: Service, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method: "POST", body: input === undefined ? undefined : JSON.stringify(input) });
	const response = await service.handle({ req, url, path, method: "POST", body: async () => input });
	if (!response) throw new Error(`unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};

test("conversion deployments analyze a repository snapshot and persist queryable results", async () => {
	const repository = (await call(stemma, "/stemma/api/repos", { name: `Conversion ${crypto.randomUUID()}` })).data;
	const rid = repository.rid;
	expect(typeof rid).toBe("string");
	const first = await commitToBranch(rid, "master", "input", new Map([
		["transforms/one.py", "from pyspark.sql import functions as F\n"],
		["transforms/two.py", "import pyspark.sql\n"],
		["transforms/clean.py", "value = 1\n"],
	]));
	const input = { targetRepositoryRid: rid, definition: { type: "conversionAgent", conversionAgent: { sourceComputeEngine: "PYSPARK", targetComputeEngine: "POLARS", pullRequestStrategy: "ONE_PER_RUN", targetTransformsFiles: [] as { filePath: string }[] } } };
	const deployed = await call(deployAgent, "/ai-fde/api/deployAgent", input);
	expect(deployed.status).toBe(200);
	expect(deployed.data.commitHash).toBe(first.hash);
	expect(deployed.data.status).toBe("NEEDS_REVIEW");
	expect(deployed.data.proposedReviewGroups).toEqual([["transforms/one.py", "transforms/two.py"]]);
	expect(deployed.data.files.find((file: { filePath: string }) => file.filePath === "transforms/one.py").sparkImports).toEqual(["pyspark.sql"]);
	await commitToBranch(rid, "master", "remove Spark", new Map([["transforms/clean.py", "value = 2\n"]]));
	const status = await call(agentStatus, `/ai-fde/api/agentDeployments/${deployed.data.agentDeployment}/status`);
	expect(status.data.commitHash).toBe(first.hash);
	const second = await call(nativeDeployAgent, "/transforms-agents-service/api/deployAgent", input);
	expect(second.data.status).toBe("NO_CHANGES");
	expect(second.data.proposedReviewGroups).toEqual([]);
	expect((await call(nativeAgentStatus, `/transforms-agents-service/api/agentDeployments/${second.data.agentDeployment}/status`)).data.status).toBe("NO_CHANGES");
	const bulk = await call(agentStatus, "/ai-fde/api/agentDeployments/bulkAgentStatus", { agentDeployments: [deployed.data.agentDeployment, second.data.agentDeployment, "missing"] });
	expect(Object.keys(bulk.data.statuses)).toHaveLength(2);
	expect(bulk.data.statuses[second.data.agentDeployment].status).toBe("NO_CHANGES");
	expect((await call(agentStatus, "/ai-fde/api/agentDeployments/missing/status")).status).toBe(404);
	expect((await call(agentStatus, "/ai-fde/api/agentDeployments/bulkAgentStatus", { agentDeployments: [5] })).status).toBe(400);
	input.definition.conversionAgent.targetTransformsFiles = [{ filePath: "missing.py" }];
	expect((await call(deployAgent, "/ai-fde/api/deployAgent", input)).status).toBe(404);
	expect((await call(deployAgent, "/ai-fde/api/deployAgent", {})).status).toBe(400);
});
