import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
const admin = { cookie: "" };
const alice = { cookie: "" };
const bob = { cookie: "" };

const req = (u: { cookie: string }, method: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin, cookie: u.cookie },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_lib_53_sweeps", { FOSSANTIR_ENFORCE_AUTHZ: "1" });
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "root", displayName: "Root", password: "root password 1" }),
	});
	admin.cookie = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	for (const [u, name] of [[alice, "alice"], [bob, "bob"]] as const) {
		await req(admin, "POST", "/fossantir/api/admin/users", { username: name, displayName: name, password: `${name} password 1` });
		u.cookie = (await login(origin, name, `${name} password 1`)).cookie;
	}
}, 200000);
afterAll(() => server?.stop());

test("a user cannot change or delete a sweep schedule scoped to another user's project", async () => {
	const project = await req(alice, "POST", "/compass/api/hierarchy/projects", { name: `p-${crypto.randomUUID().slice(0, 8)}`, namespaceRid: "ri.compass.main.folder.0" });
	expect(project.status).toBe(200);
	const projectBody = await project.json();
	const projectRid = (projectBody.resource?.rid ?? projectBody.rid) as string;
	const created = await req(alice, "POST", "/linter/api/linter/sweep-schedules/create", {
		name: "alice sweep",
		namespaceRid: projectRid,
		resourceScope: { projectScope: { projectRids: [projectRid] } },
		enabled: false,
	});
	expect(created.status).toBe(200);
	const rid = (await created.json()).rid as string;
	const attempts = [
		["POST", "/linter/api/linter/sweep-schedules/update-sweep-schedules", { rid, name: "bob was here" }],
		["PUT", `/linter/api/linter/sweep-schedules/${encodeURIComponent(rid)}`, { name: "bob was here" }],
		["POST", "/linter/api/linter/sweep-schedules/enable-sweep-schedules", { sweepScheduleRids: [rid] }],
		["POST", "/linter/api/linter/sweep-schedules/trigger-sweep-schedules", { sweepScheduleRids: [rid] }],
		["PUT", `/linter/api/linter/sweep-schedules/${encodeURIComponent(rid)}/automation`, { enabled: true }],
		["POST", "/linter/api/linter/sweep-schedules/delete-sweep-schedules", { sweepScheduleRids: [rid] }],
		["DELETE", `/linter/api/linter/sweep-schedules/${encodeURIComponent(rid)}`, undefined],
	] as const;
	for (const [method, path, body] of attempts) {
		const response = await req(bob, method, path, body);
		expect(`${method} ${path} ${[403, 404].includes(response.status)}`).toBe(`${method} ${path} true`);
	}
	const after = await req(alice, "GET", `/linter/api/linter/sweep-schedules/${encodeURIComponent(rid)}`);
	expect(after.status).toBe(200);
	const schedule = await after.json();
	expect(schedule.name).toBe("alice sweep");
	expect(schedule.enabled).toBe(false);
	expect(schedule.automationEnabled).toBe(false);
	expect(schedule.sweeps).toHaveLength(0);
	const own = await req(alice, "PUT", `/linter/api/linter/sweep-schedules/${encodeURIComponent(rid)}`, { name: "renamed" });
	expect(own.status).toBe(200);
	const removed = await req(alice, "DELETE", `/linter/api/linter/sweep-schedules/${encodeURIComponent(rid)}`);
	expect(removed.status).toBe(204);
});

test("a user cannot read another user's sweep schedule or its recommendations", async () => {
	const project = await req(alice, "POST", "/compass/api/hierarchy/projects", { name: `p-${crypto.randomUUID().slice(0, 8)}`, namespaceRid: "ri.compass.main.folder.0" });
	const projectBody = await project.json();
	const projectRid = (projectBody.resource?.rid ?? projectBody.rid) as string;
	const datasets = await req(alice, "POST", "/foundry-catalog/api/catalog/datasets", { path: `/x/${crypto.randomUUID()}`, parentFolderRid: projectRid, name: "alice-secret-dataset" });
	const datasetRid = (await datasets.json()).rid as string;
	const schedule = await req(alice, "POST", "/scheduler/api/scheduler/create-schedules", [
		{
			name: "alice-secret-schedule",
			projectRids: [projectRid],
			trigger: { type: "time", time: { time: { cronExpression: "0 0 9 * * ?", timeZone: "UTC" } } },
			action: { type: "runBuild", runBuild: { branch: "master", forceBuild: true, jobSpecSelections: [{ type: "single", single: { datasetRid } }] } },
		},
	]);
	expect(schedule.status).toBe(200);
	const created = await req(alice, "POST", "/linter/api/linter/sweep-schedules/create", {
		name: "alice private sweep",
		namespaceRid: projectRid,
		resourceScope: { projectScope: { projectRids: [projectRid] } },
		ruleScope: { rulePresets: ["PIPELINE_COST_RULES"] },
	});
	const rid = (await created.json()).rid as string;
	const own = await req(alice, "POST", "/linter/api/linter/v2/recommendations/search", { clause: { sweepScheduleRid: [rid] } });
	const ownText = await own.text();
	expect(ownText).toContain("alice-secret-schedule");
	for (const [method, path, body] of [
		["POST", "/linter/api/linter/v2/recommendations/search", { clause: { sweepScheduleRid: [rid] } }],
		["POST", "/linter/api/linter/v1/recommendations/search", {}],
		["POST", "/foundry-search/api/linter/v2/recommendations/search", {}],
		["POST", "/linter/api/linter/v2/recommendations/stats", { clause: { sweepScheduleRid: [rid] } }],
		["POST", "/linter/api/linter/sweep-schedules/get-bulk", { sweepScheduleRids: [rid] }],
		["POST", "/linter/api/linter/sweep-schedules/get-sweep-schedules-by-namespace", { namespaceRids: [] }],
		["GET", `/linter/api/linter/sweep-schedules/${encodeURIComponent(rid)}`, undefined],
	] as const) {
		const response = await req(bob, method, path, body);
		const text = await response.text();
		expect(`${path} ${text.includes("alice-secret-schedule") || text.includes("alice private sweep")}`).toBe(`${path} false`);
	}
	const stats = await req(bob, "POST", "/linter/api/linter/v2/recommendations/stats", { clause: { sweepScheduleRid: [rid] } }).then((r) => r.json());
	expect(stats.totalCount).toBe(0);
});
