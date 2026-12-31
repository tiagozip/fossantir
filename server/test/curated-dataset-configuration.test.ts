import { expect, test } from "bun:test";
import { kvGet, pg } from "../db";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import { byRid, filesOf, resources } from "../lib/store";
import { recordsOf } from "../lib/dataset-records";
import { buildRuns } from "../lib/build-runs";
import curated from "../services/curated-dataset-configuration";

const call = async (method: string, path: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	const response = await curated.handle({ method, path: url.pathname, url, req: new Request(url, { method }), body: async () => payload });
	expect(response?.status).toBe(200);
	return response!.json();
};

test("curation configurations create catalog output datasets and retain immutable versions", async () => {
	const project = resources.find((resource) => resource.type === "compass-project")!;
	const sourceRid = createDatasetAt(`Home/${project.name}/trace-source-${crypto.randomUUID()}`);
	commitCsv(sourceRid, "master", "SNAPSHOT", "traceId,status,toolNames\n1,SUCCESS,search\n2,FAILED,search\n", [{ name: "traceId", type: "STRING", nullable: false }, { name: "status", type: "STRING", nullable: false }, { name: "toolNames", type: "STRING", nullable: true }]);
	const exportId = crypto.randomUUID();
	await pg`insert into telemetry_exports (org_rid, export_id, config) values ('test', ${exportId}, ${{ projectRids: [project.rid], typeSpecificExport: { type: "streamExport", streamExport: { streamDatasetRid: sourceRid, branch: "master" } } }})`;
	const created = await call("POST", "/ai-fde/api/curated-dataset-configurations", { logSource: { type: "export", export: { exportId, projectRid: project.rid } }, outputProjectRid: project.rid, outputDatasetName: `training-${crypto.randomUUID()}`, outputType: "SFT_TRAINING_SET", traceSelectionStrategy: { type: "dynamic", dynamic: { filter: { type: "and", and: { filters: [] } } } } });
	expect(created.version).toBe(1);
	expect(byRid(created.outputDatasetRid)?.parent).toBe(project.rid);
	const updated = await call("PUT", `/ai-fde/api/curated-dataset-configurations/${created.rid}`, { traceSelectionStrategy: { type: "dynamic", dynamic: { filter: { type: "requestStatus", requestStatus: { status: "SUCCESS" } } } } });
	expect(updated.version).toBe(2);
	const first = await call("GET", `/ai-fde/api/curated-dataset-configurations/${created.rid}/versions/1`);
	expect(first.traceSelectionStrategy.dynamic.filter.type).toBe("and");
	const second = await call("GET", `/ai-fde/api/curated-dataset-configurations/${created.rid}/versions/2`);
	expect(second.traceSelectionStrategy.dynamic.filter.requestStatus.status).toBe("SUCCESS");
	expect(second.outputDatasetRid).toBe(first.outputDatasetRid);
	const stored = await kvGet<Record<string, { version: number }[]>>("curated-dataset-configurations", "revisions");
	expect(stored?.[created.rid].map((revision) => revision.version)).toEqual([1, 2]);
	const firstBuild = await call("POST", `/ai-fde/api/curated-dataset-configurations/${created.rid}/runBuild`);
	expect(buildRuns.some((run) => run.buildRid === firstBuild.buildRid && run.status === "SUCCEEDED")).toBe(true);
	expect((await recordsOf(created.outputDatasetRid)).map((row) => row.traceId)).toEqual(["1"]);
	expect(filesOf(created.outputDatasetRid).at(-1)?.content).toContain("SUCCESS");
	const restored = await kvGet<Record<string, { version: number }[]>>("curated-dataset-configurations", "revisions");
	expect(restored?.[created.rid].length).toBe(2);
	await pg`delete from telemetry_exports where export_id = ${exportId}`;
});
