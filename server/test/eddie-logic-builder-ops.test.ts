import { expect, test } from "bun:test";
import { claim, createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { removeProvider, saveProvider } from "../lib/llm-providers";
import eddie from "../services/eddie";

const call = async (route: string, payload: unknown) => {
		const url = new URL(`http://localhost/eddie/api${route}`);
		const response = await eddie.handle({ req: new Request(url, { method: "POST" }), url, path: url.pathname, method: "POST", body: async () => payload });
		expect(response?.status).toBe(200);
		return response?.json();
};

test("logic batch lookup returns persisted resources and omits unknown RIDs", async () => {
	const created = await call("/logic/create", { name: "Batch lookup" });
	const rid = created.logic.rid;
	const found = await call("/logic/get/by-rids", [rid, "ri.eddie.main.logic.nonexistent"]);
	expect(found.logics).toEqual({ [rid]: created.logic });
});

test("creates a sandbox from main and records its rebase parent and content", async () => {
 const created = await call("/logic/create", {name: "Rebase test"});
 const rid = created.logic.rid;
 const branch = await call(`/logic/${rid}/sandboxes/create`, {name: "Feature"});
 expect(branch.sandbox.version).toBe(created.initialVersion.id);
 const draft = await call(`/logic/${rid}/sandboxes/${branch.sandbox.id}/push`, {snapshot: {functions: [{definition: {id: "draft"}}]}});
 const laterBranch = await call(`/logic/${rid}/sandboxes/create`, {name: "Independent"});
 expect(laterBranch.sandbox.version).not.toBe(draft.newVersionId);
 const base = await call(`/logic/${rid}/sandboxes/${created.initialSandbox.id}/push`, {message: "main change"});
 const rebased = await call(`/logic/${rid}/sandboxes/${branch.sandbox.id}/rebase`, {versionIdToRebaseOn: base.newVersionId});
 expect(rebased.newVersion).toMatchObject({parentId: base.newVersionId, sandboxId: branch.sandbox.id});
 const url = new URL(`http://localhost/eddie/api/logic/${rid}/sandboxes/${branch.sandbox.id}/latest`);
 const res = await eddie.handle({req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({})});
 expect(await res?.json()).toMatchObject({version: {id: rebased.newVersion.id}, logic: {functions: [{definition: {id: "draft"}}]}});
});

const send = async (method: string, route: string, payload: unknown = {}) => {
	const url = new URL(`http://localhost/eddie/api${route}`);
	const response = await eddie.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
	if (!response) throw new Error(`unhandled ${method} ${route}`);
	return { status: response.status, value: await response.json() };
};

const modelRid = (name: string) => `ri.language-model-service..language-model.${name}`;
const logicFunction = (id: string, rids: { model?: string; functionRid?: string; dataset?: string }) => ({
	definition: { id, displayName: id, arguments: {} },
	implementation: {
		transforms: [
			...(rids.model ? [{ id: "llm", transformId: "llmCompletionToLiteral", arguments: { model: { type: "model", model: { modelIdentifier: { languageModelRid: rids.model } } } } }] : []),
			...(rids.functionRid ? [{ id: "call", transformId: "executeFunction", arguments: { functionRid: { type: "string", string: { value: rids.functionRid } } } }] : []),
			...(rids.dataset ? [{ id: "data", transformId: "literalIdentity", arguments: { literal: { type: "string", string: { value: rids.dataset } } } }] : []),
		],
	},
});

const createLogic = async (functions: unknown[]) => {
	const { value } = await send("POST", "/logic/create", { name: `resources ${crypto.randomUUID().slice(0, 8)}` });
	const base = `/logic/${value.logic.rid}`;
	const sandbox = `${base}/sandboxes/${value.initialSandbox.id}`;
	const pushed = await send("POST", `${sandbox}/push`, { snapshot: { functions } });
	return { rid: value.logic.rid as string, sandboxId: value.initialSandbox.id as string, base, sandbox, versionId: pushed.value.newVersionId as string };
};

test("getResources lists the rids of a function and of the functions it calls", async () => {
	const dataset = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const inner = await createLogic([logicFunction("inner", { dataset, model: modelRid("inner-model") })]);
	const published = await send("POST", `/logic/publish/${inner.rid}/${inner.sandboxId}`, { currentVersionId: inner.versionId });
	const functionRid = published.value.success.publishedFunctions[0].functionRid as string;
	const outer = await createLogic([logicFunction("outer", { functionRid }), logicFunction("empty", {})]);
	const resources = (id: string, query = "") => send("GET", `${outer.base}/version/${outer.versionId}/logicFunction/${id}/getResources${query}`);

	const all = (await resources("outer")).value;
	expect(all.directDependencies).toEqual([functionRid]);
	expect(all.transitiveDependencies.sort()).toEqual([dataset, modelRid("inner-model")].sort());
	expect(all.resources).toHaveLength(3);
	expect((await resources("outer", "?directDependenciesOnly=true")).value.resources).toEqual([functionRid]);
	expect((await resources("empty")).value.resources).toEqual([]);
	expect((await send("GET", `${outer.base}/version/missing/logicFunction/outer/getResources`)).status).toBe(404);
});

test("resources of another organization are hidden and cannot be swapped in", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const member = async (name: string): Promise<CurrentUser> => {
		const { id, username } = await createUser({ username: `${name}-${suffix}`, isAdmin: false });
		return { id, username, displayName: username, email: "", isAdmin: false };
	};
	const [author, outsider] = [await member("author"), await member("outsider")];
	setOrganizationMembers(createOrganization(`logic-a-${suffix}`).rid, [author.id]);
	setOrganizationMembers(createOrganization(`logic-b-${suffix}`).rid, [outsider.id]);
	const [own, foreign] = [`ri.foundry.main.dataset.own-${suffix}`, `ri.foundry.main.dataset.foreign-${suffix}`];
	claim(own, "dataset", author);
	claim(foreign, "dataset", outsider);
	const logic = await userContext.run(author, () => createLogic([logicFunction("fn", { dataset: own })]));
	const listed = (user: CurrentUser) =>
		userContext.run(user, async () => (await send("GET", `${logic.base}/version/${logic.versionId}/logicFunction/fn/getResources`)).value.resources);
	expect(await listed(author)).toEqual([own]);
	expect(await listed(outsider)).toEqual([]);
	const swap = (user: CurrentUser) => userContext.run(user, () => send("POST", `${logic.sandbox}/replaceResources`, { replacements: { [own]: foreign } }));
	await expect(swap(author)).rejects.toThrow("denied");
	await expect(swap(outsider)).rejects.toThrow("denied");
	expect((await send("GET", `${logic.sandbox}/latest`)).value.version.id).toBe(logic.versionId);
});

test("replaceResources saves a version and validateModelSwap checks the catalog", async () => {
	const stamp = new Date().toISOString();
	await saveProvider({ id: "swap-local", name: "Swap", type: "openai-compatible", baseUrl: "http://127.0.0.1:6331", apiKey: null, keyHint: null, models: ["swap-chat"], createdAt: stamp, updatedAt: stamp });
	try {
		const { catalog } = await import("../lib/llm-providers");
		const target = catalog().find((model) => model.modelId === "swap-chat")?.rid as string;
		const old = modelRid("retired");
		const logic = await createLogic([logicFunction("first", { model: old }), logicFunction("second", { model: old }), logicFunction("plain", {})]);
		const validate = async (body: unknown) => (await send("POST", `${logic.sandbox}/validateModelSwap`, body)).value;
		expect(await validate({ modelRid: target })).toEqual({ result: { type: "valid", valid: {} }, errors: [] });
		expect((await validate({ modelRid: modelRid("nowhere") })).errors).toEqual([{ type: "modelNotFound", modelNotFound: { modelRid: modelRid("nowhere") } }]);
		expect((await validate({ modelRid: target, logicFunctionId: "plain" })).result.type).toBe("invalid");

		const replace = (body: unknown) => send("POST", `${logic.sandbox}/replaceResources`, body);
		expect((await replace({ replacements: { [old]: modelRid("nowhere") } })).status).toBe(400);
		expect((await replace({ replacements: { [old]: target }, currentVersionId: "stale" })).status).toBe(409);
		const replaced = await replace({ replacements: { [old]: target }, logicFunctionId: "first" });
		expect(replaced.value.resources).toEqual([target]);
		const { version, logic: saved } = (await send("GET", `${logic.sandbox}/latest`)).value;
		expect(version).toMatchObject({ id: replaced.value.newVersionId, parentId: logic.versionId });
		expect(saved.functions).toEqual([logicFunction("first", { model: target }), logicFunction("second", { model: old }), logicFunction("plain", {})]);
		expect((await replace({ replacements: { "ri.absent.main.thing.x": target } })).value).toEqual({ resources: [] });
	} finally {
		await removeProvider("swap-local");
	}
});
