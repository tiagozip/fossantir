import { beforeAll, expect, test } from "bun:test";
import { kvGet, kvSet } from "../db";
import { currentUser, fallbackUser, userContext } from "../lib/current-user";
import { flush, resources } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { excavator, eddieExcavator } from "../services/excavator";
import type { Service } from "../router";

const project = `ri.compass.main.project.${crypto.randomUUID()}`;
const first = `ri.eddie.main.pipeline.${crypto.randomUUID()}`;
const second = `ri.eddie.main.pipeline.${crypto.randomUUID()}`;
const call = async (path: string, body: unknown = {}, method = "POST", service: Service = excavator) => {
	const url = new URL(`http://localhost${service.prefix}${path.replace(/^\/excavator/, "")}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => body });
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};
const read = async (path: string, body: unknown = {}, method = "POST", service: Service = excavator) => {
	const response = await call(path, body, method, service);
	expect(response.status).toBe(200);
	return response.json();
};
beforeAll(async () => {
	const createdAt = new Date().toISOString();
	for (const [rid, type, parent] of [[project, "compass-project", null], [first, "eddie-pipeline", project], [second, "eddie-pipeline", null]] as const)
		resources.push({ rid, name: rid, type, parent, createdAt, updatedAt: createdAt, createdBy: currentUser().id });
	await flush();
});
const create = (pipelines: unknown, name = "migration") => read("/excavator/create", { enrollmentRid, type: { type: "migrateToFaster", migrateToFaster: {} }, pipelines, metadata: { name } });

test("persists selected pipelines, pages runs, reads statuses and cancels", async () => {
	expect((await read("/excavator/types", {}, "GET")).types).toContain("MIGRATE_TO_FASTER");
	const { excavatorId } = await create({ type: "discreteSet", discreteSet: { pipelines: [first, second, first] } }, "test migration");
	const stored = await kvGet<{ entries: [string, { pipelines: unknown[] }][] }>("excavator", "runs");
	expect(stored?.entries.find(([id]) => id === excavatorId)?.[1].pipelines).toHaveLength(2);
	const state = await read(`/excavator/${excavatorId}/status`, {}, "GET");
	expect(state.status.type).toBe("pending");
	expect(state.statistics).toMatchObject({ total: 2, pending: 2, cancelled: 0 });
	expect(state.name).toBe("test migration");
	const page = await read(`/excavator/${excavatorId}/pipelines`, { pageSize: 1 });
	expect(page.pipelines[0].pipelineRid).toBe(first);
	expect(page.nextCursor).toBe("1");
	const next = await read(`/excavator/${excavatorId}/pipelines`, { pageSize: 1, cursor: page.nextCursor });
	expect(next.pipelines[0].pipelineRid).toBe(second);
	expect(next.nextCursor).toBeNull();
	expect(await read(`/excavator/${excavatorId}/pipeline-statuses`, { pipelineRids: [second] })).toEqual({ pipelineStatuses: { [second]: { type: "pending", pending: {} } } });
	const list = await read("/excavator/all-runs", { enrollmentRid, pageSize: 1000 });
	expect(list.excavators.find((run: { excavatorId: string }) => run.excavatorId === excavatorId).statistics.total).toBe(2);
	expect((await read("/excavator/all-runs", { enrollmentRid: "another" })).excavators).toEqual([]);
	expect((await call(`/excavator/cancel/${excavatorId}`)).status).toBe(204);
	const cancelled = await read(`/excavator/${excavatorId}/status`, {}, "GET", eddieExcavator);
	expect(cancelled.status.type).toBe("cancelled");
	expect(cancelled.statistics.cancelled).toBe(2);
	expect((await read(`/excavator/${excavatorId}/pipeline-statuses`, {})).pipelineStatuses[first].type).toBe("cancelled");
	expect((await kvGet<{ entries: [string, { status: { type: string } }][] }>("excavator", "runs"))?.entries.find(([id]) => id === excavatorId)?.[1].status.type).toBe("cancelled");
	await userContext.run({ ...fallbackUser, id: "not-the-owner", isAdmin: false }, async () => {
		expect((await call(`/excavator/${excavatorId}/status`, {}, "GET")).status).toBe(404);
		expect((await read("/excavator/all-runs", { enrollmentRid })).excavators).toEqual([]);
		expect((await call(`/excavator/cancel/${excavatorId}`)).status).toBe(404);
	});
});

test("reads the persisted enabled migration types", async () => {
	const enabled = await kvGet<string[]>("excavator", "types");
	try {
		await kvSet("excavator", "types", ["MIGRATE_MODEL"]);
		expect(await read("/excavator/types", {}, "GET")).toEqual({ types: ["MIGRATE_MODEL"] });
		expect((await call("/excavator/create", { enrollmentRid, type: { type: "migrateToFaster", migrateToFaster: {} }, pipelines: { type: "discreteSet", discreteSet: { pipelines: [first] } } })).status).toBe(400);
	} finally {
		await kvSet("excavator", "types", enabled);
	}
});

test("computes project and enrollment selections and rejects invalid requests", async () => {
	const scoped = await create({ type: "projectsRun", projectsRun: { projects: [project] } });
	expect((await read(`/excavator/${scoped.excavatorId}/pipelines`)).pipelines.map((pipeline: { pipelineRid: string }) => pipeline.pipelineRid)).toEqual([first]);
	const all = await create({ type: "entireEnrollmentRun", entireEnrollmentRun: {} });
	expect((await read(`/excavator/${all.excavatorId}/status`, {}, "GET")).statistics.total).toBe(resources.filter((resource) => resource.type === "eddie-pipeline").length);
	const empty = await create({ type: "discreteSet", discreteSet: { pipelines: [] } });
	expect((await read(`/excavator/${empty.excavatorId}/status`, {}, "GET")).status.type).toBe("completed");
	expect((await call(`/excavator/${all.excavatorId}/pipelines`, { cursor: "bad" })).status).toBe(400);
	expect((await call("/excavator/create", { enrollmentRid, type: { type: "unknown" }, pipelines: {} })).status).toBe(400);
	expect((await call("/excavator/create", { enrollmentRid, type: { type: "migrateModel", migrateModel: {} }, pipelines: { type: "discreteSet", discreteSet: { pipelines: ["missing"] } } })).status).toBe(400);
	expect((await call("/excavator/missing/status", {}, "GET")).status).toBe(404);
});
