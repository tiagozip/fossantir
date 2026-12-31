import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { trashedRids } from "../services/compass";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.asl-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;

const person = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `asl-${name}-${suffix}`, isAdmin: false });
	return { id, username, displayName: username, email: "", isAdmin: false };
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	return (await userContext.run(user, () => dispatch(req, url, url.pathname))) as Response;
};

const add = (rid: string, type: Resource["type"], parent: string, createdBy: string) => {
	const time = new Date().toISOString();
	const resource: Resource = { rid, name: rid.split(".").pop() as string, type, parent, createdBy, createdAt: time, updatedAt: time };
	resources.push(resource);
	return resource;
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	owner = await person("owner");
	viewer = await person("viewer");
	outsider = await person("outsider");
	add(project, "compass-project", "ri.compass.main.folder.0", owner.id);
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: owner.id } },
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	delete state.roleGrants[project];
	for (let index = resources.length - 1; index >= 0; index--) if (resources[index].rid === project || resources[index].parent === project) resources.splice(index, 1);
});

const recommendationsFor = async (user: CurrentUser, parent: string) => {
	const dataset = `ri.foundry.main.dataset.asl-${crypto.randomUUID()}`;
	add(dataset, "dataset", parent, user.id);
	const schedule = await call(user, "POST", "/scheduler/api/scheduler/create-schedules", [{
		name: `asl-${suffix}`,
		projectRids: [parent],
		trigger: { type: "time", time: { time: { cronExpression: "0 0 9 * * ?", timeZone: "UTC" } } },
		action: { type: "runBuild", runBuild: { branch: "master", forceBuild: true, jobSpecSelections: [{ type: "single", single: { datasetRid: dataset } }] } },
	}]);
	expect(schedule.status).toBe(200);
	const sweep = await call(user, "POST", "/linter/api/linter/sweep-schedules/create", {
		name: `asl-${suffix}`, namespaceRid: parent,
		resourceScope: { projectScope: { projectRids: [parent] } },
		ruleScope: { rulePresets: ["PIPELINE_COST_RULES"] },
	});
	expect(sweep.status).toBe(200);
	const { rid } = await sweep.json();
	return async () => {
		const found = await call(user, "POST", "/linter/api/linter/v2/recommendations/search", { clause: { sweepScheduleRid: [rid] } });
		return (await found.json()).hits.map((hit: { recommendation: { rid: string } }) => hit.recommendation) as { rid: string; action: { status: string; issueRid?: string } }[];
	};
};

test("every linter sweep schedule gets its own rid", async () => {
	const create = async (user: CurrentUser, name: string) => {
		const response = await call(user, "POST", "/linter/api/linter/sweep-schedules/create", { name, namespaceRid: project, enabled: false });
		expect(response.status).toBe(200);
		return (await response.json()).rid as string;
	};
	const first = await create(owner, "first");
	const second = await create(owner, "second");
	expect(second).not.toBe(first);
	expect((await (await call(owner, "GET", `/linter/api/linter/sweep-schedules/${first}`)).json()).name).toBe("first");
});

test("a refused linter batch changes nothing", async () => {
	const other = `ri.compass.main.folder.asl-other-${suffix}`;
	add(other, "compass-project", "ri.compass.main.folder.0", outsider.id);
	state.roleGrants[other] = [{ role: "compass:manage", principal: { type: "USER", id: outsider.id } }];
	const mine = await recommendationsFor(owner, project);
	const theirs = await recommendationsFor(outsider, other);
	const [own] = await mine();
	const [foreign] = await theirs();
	const base = "/linter/api/linter/recommendations";
	const action = { action: { status: "SNOOZED" } };
	expect((await call(owner, "POST", `${base}/update-recommendations`, { [own.rid]: action, [foreign.rid]: action })).status).toBe(403);
	expect((await mine()).find(({ rid }) => rid === own.rid)?.action.status).toBe(own.action.status);
	const refused = await call(owner, "POST", `${base}/create-issues-from-recommendations`, [own.rid, foreign.rid]);
	expect(refused.status).toBe(403);
	expect((await mine()).find(({ rid }) => rid === own.rid)?.action.issueRid ?? null).toBe(own.action.issueRid ?? null);
	expect((await call(owner, "POST", `${base}/update-recommendations`, { [own.rid]: action })).status).toBe(200);
	expect((await mine()).find(({ rid }) => rid === own.rid)?.action.status).toBe("SNOOZED");
	delete state.roleGrants[other];
	for (let index = resources.length - 1; index >= 0; index--) if (resources[index].rid === other || resources[index].parent === other) resources.splice(index, 1);
});

test("fix proposals for different recommendations have different rids", async () => {
	const recommendations = [...(await (await recommendationsFor(owner, project))()), ...(await (await recommendationsFor(owner, project))())];
	const responses = await Promise.all(recommendations.map(({ rid }) =>
		call(owner, "POST", "/linter/api/linter/fix/generateFixProposal", { recommendationRid: rid })));
	const proposals = await Promise.all(responses.filter((response) => response.ok).map(async (response) => (await response.json()).fixProposal));
	expect(proposals.length).toBeGreaterThan(1);
	expect(new Set(proposals.map(({ rid }) => rid)).size).toBe(proposals.length);
});

test("related workbooks skip the ones the caller cannot open", async () => {
	const objectSetRid = `ri.object-set.main.object-set.${crypto.randomUUID()}`;
	const analyses = [{ workbookTabId: "tab", name: "Tab", analysis: {}, objectSetRid: { type: "objectSetRid", objectSetRid } }];
	const hidden = Object.assign(add(`ri.hubble.main.workbook.asl-hidden-${suffix}`, "insight-workbook" as never, project, owner.id), { analyses, currentVersion: 1 });
	const own = Object.assign(add(`ri.hubble.main.workbook.asl-own-${suffix}`, "insight-workbook" as never, project, outsider.id), { analyses, currentVersion: 1 });
	state.roleGrants[own.rid] = [{ role: "compass:manage", principal: { type: "USER", id: outsider.id } }];
	const related = async (user: CurrentUser) =>
		(await (await call(user, "POST", "/hubble-server/api/insight/objectSet/workbooks", { objectSetRids: [objectSetRid] })).json()).objectSetsToRelatedWorkbooks;
	expect(await related(viewer)).toEqual({ [objectSetRid]: { primaryWorkbookRid: hidden.rid, creatorUser: owner.id } });
	expect(await related(outsider)).toEqual({ [objectSetRid]: { primaryWorkbookRid: own.rid, creatorUser: outsider.id } });
	delete state.roleGrants[own.rid];
	expect(await related(await person("stranger"))).toEqual({});
});

test("table metadata status reports trashed datasets", async () => {
	const rid = `ri.foundry.main.dataset.asl-trash-${suffix}`;
	add(rid, "dataset", project, owner.id);
	const status = async (user: CurrentUser) =>
		(await call(user, "POST", "/monocle/api/table/metadata-status", { metadataRequest: { tableIds: [rid], branch: "master" } }));
	expect((await (await status(viewer)).json())[rid].resourceInfo.isInTrash).toBe(false);
	trashedRids.add(rid);
	expect((await (await status(viewer)).json())[rid].resourceInfo.isInTrash).toBe(true);
	trashedRids.delete(rid);
	expect((await status(outsider)).status).toBe(403);
});
