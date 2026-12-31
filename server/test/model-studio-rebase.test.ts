import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { settleTraining } from "../services/models";

beforeAll(async () => {
	await loadServices();
});

const member = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false };
const outsider = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false };
for (const user of [member, outsider])
	setOrganizationMembers(createOrganization(`Rebase ${user.id}`).rid, [user.id]);

const send = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const data = async (path: string, method = "GET", payload?: unknown) => {
	const response = await send(path, method, payload);
	expect(response.status).toBe(200);
	return response.json();
};

const branch = "ri.branch.main.branch.rebase";
const rebaseOf = (strategy?: string) => ({
	sourceBranch: { type: "global", global: { type: "nonDefault", nonDefault: branch } },
	targetBranch: { type: "global", global: { type: "default", default: {} } },
	strategy,
});

const setup = async () => {
	const studio = (await data("/models/api/studio", "POST", { name: "Rebase" })).modelStudio.rid;
	const config = (await data(`/models/api/studio/${studio}/config`, "POST", { name: "Config" })).config.rid;
	const base = `/models/api/studio/${studio}/config/${config}`;
	const commit = (changelog: string, on = "") => data(`${base}${on && `?branch=${on}`}`, "POST", { changelog });
	const latest = async (on = "") => (await data(`${base}/version${on && `?branch=${on}`}`)).changelog;
	const screenNeedsRebase = async () => {
		const response = await send("/graphql-gateway/api/bulk", "POST", {
			requests: [{
				name: "GlobalBranchChangesPageQuery",
				variables: { modelStudioRid: studio, configRid: config, globalBranchRid: branch },
			}],
		});
		const event = (await response.text()).split("\n").find((line) => line.startsWith("data:"));
		return JSON.parse(event?.slice(5) ?? "{}").data.modelStudio.configV2.branch.rebaseStatus.needsRebase;
	};
	return { base, commit, latest, screenNeedsRebase };
};

test("rebasing updates the branch from main and never writes to main", () =>
	userContext.run(member, async () => {
		const { base, commit, latest, screenNeedsRebase } = await setup();
		await commit("main one");
		await commit("branch one", branch);
		expect((await data(`${base}/rebase/status`, "POST", rebaseOf())).needsRebase).toBe(false);
		expect(await screenNeedsRebase()).toBe(false);
		await commit("main two");
		expect((await data(`${base}/rebase/status`, "POST", rebaseOf())).needsRebase).toBe(true);
		expect(await screenNeedsRebase()).toBe(true);
		expect((await send(`${base}/rebase`, "POST", rebaseOf())).status).toBe(409);
		expect((await send(`${base}/rebase`, "POST", rebaseOf("OTHER"))).status).toBe(400);
		await data(`${base}/rebase`, "POST", rebaseOf("KEEP_SOURCE"));
		expect(await latest(branch)).toBe("branch one");
		expect(await latest()).toBe("main two");
		expect(await screenNeedsRebase()).toBe(false);
		await commit("main three");
		expect(await screenNeedsRebase()).toBe(true);
		await data(`${base}/rebase`, "POST", rebaseOf("TAKE_TARGET"));
		expect(await latest(branch)).toBe("main three");
		expect(await latest()).toBe("main three");
		expect(await screenNeedsRebase()).toBe(false);
	}));

test("run lists honour the branch argument", () =>
	userContext.run(member, async () => {
		const { base, commit } = await setup();
		await commit("main");
		await commit("branch", branch);
		await data(`${base}/launch`, "POST", {});
		const { run } = await data(`${base}/launch?branch=${branch}`, "POST", {});
		await settleTraining();
		const rids = async (path: string) => (await data(`${base}${path}`)).runs.map((item: { rid: string }) => item.rid);
		expect(await rids("/runs")).toHaveLength(2);
		expect(await rids(`/runs?branch=${branch}`)).toEqual([run.rid]);
		expect(await rids(`/version/2/runs?branch=${branch}`)).toEqual([run.rid]);
		expect(await rids("/version/2/runs?branch=ri.branch.main.branch.other")).toEqual([]);
	}));

test("another organization cannot rebase a studio or list its runs", async () => {
	const base = await userContext.run(member, async () => {
		const studio = await setup();
		await studio.commit("main");
		return studio.base;
	});
	await userContext.run(outsider, async () => {
		expect([403, 404]).toContain((await send(`${base}/rebase`, "POST", rebaseOf("TAKE_TARGET"))).status);
		expect([403, 404]).toContain((await send(`${base}/runs`)).status);
	});
});
