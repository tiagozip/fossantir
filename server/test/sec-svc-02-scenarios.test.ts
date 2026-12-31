import { expect, test } from "bun:test";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import type { Ctx, Service } from "../router";
import actionsService from "../services/actions";

const call = (service: Service, method: string, path: string, body: unknown = {}) => {
	const url = new URL(`http://localhost${path}`);
	return service.handle({ path, url, method, req: new Request(url, { method }), body: async () => body } satisfies Ctx);
};

const person = (id: string): CurrentUser => ({ id, username: id, displayName: id, email: `${id}@example.com`, isAdmin: false });
const owner = person(`sowner-${crypto.randomUUID().slice(0, 8)}`);
const attacker = person(`sattacker-${crypto.randomUUID().slice(0, 8)}`);

const create = () =>
	userContext.run(owner, async () => {
		const response = await call(actionsService, "POST", "/actions/api/actions/scenarios", {});
		const data = (await response?.json()) as any;
		return data.scenarioRid as string;
	});

const as = (user: CurrentUser, method: string, path: string, body: unknown = {}) =>
	userContext.run(user, async () => {
		const response = await call(actionsService, method, path, body);
		return { status: response?.status, text: response ? await response.text() : "" };
	});

test("another user cannot read a scenario", async () => {
	const rid = await create();
	for (const path of [`/actions/api/scenarios/${rid}`, `/actions/api/scenarios/${rid}/actions`, `/actions/api/scenarios/${rid}/version`, `/actions/api/scenarios/${rid}/runs`])
		expect((await as(attacker, "GET", path)).status).toBe(404);
	expect((await as(owner, "GET", `/actions/api/scenarios/${rid}`)).status).toBe(200);
});

test("another user cannot rebase or merge a scenario", async () => {
	const rid = await create();
	expect((await as(attacker, "POST", `/actions/api/scenarios/${rid}/rebase`)).status).toBe(404);
	expect((await as(attacker, "POST", `/actions/api/scenarios/${rid}/attemptMerge`)).status).toBe(404);
	const mine = await as(owner, "GET", `/actions/api/scenarios/${rid}`);
	expect(JSON.parse(mine.text).status).toBe("AVAILABLE");
	expect((await as(owner, "POST", `/actions/api/scenarios/${rid}/attemptMerge`)).status).toBe(200);
});

test("another user cannot inspect scenario edits or forks", async () => {
	const rid = await create();
	for (const path of [
		"/actions/api/scenarios/get-scenario-edited-entity-types",
		"/actions/api/scenarios/get-scenario-edited-entities",
		"/actions/api/scenarios/get-scenario-edits",
		"/actions/api/scenarios/get-scenario-entity-changes",
		"/actions/api/scenarios/get-conflicting-objects",
	])
		expect((await as(attacker, "POST", path, { scenarioRid: rid })).status).toBe(404);
	expect((await as(attacker, "POST", "/actions/api/scenarios/resolve-scenario-forks", { scenarioRids: [rid] })).status).toBe(404);
	expect((await as(owner, "POST", "/actions/api/scenarios/get-scenario-edits", { scenarioRid: rid })).status).toBe(200);
});

test("an admin can still reach a scenario", async () => {
	const rid = await create();
	expect((await as({ ...fallbackUser, isAdmin: true }, "GET", `/actions/api/scenarios/${rid}`)).status).toBe(200);
});
