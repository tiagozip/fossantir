import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { claim, createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { fallbackUser, userContext } from "../lib/current-user";
import { registerKind } from "../lib/connectors";
import { files, resources } from "../lib/store";
import svc from "../services/magritte-coordinator";

const prefix = "/magritte-coordinator/api";

const call = (user: typeof fallbackUser, method: string, path: string, payload?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${prefix}${path}`);
		const response = await svc.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload });
		if (!response) throw new Error(`unhandled ${method} ${path}`);
		return response;
	});

const member = {
	id: crypto.randomUUID(),
	username: "extract-member",
	displayName: "Extract member",
	email: "",
	isAdmin: false,
	roles: [],
};

test("extracts of another user's source cannot be run, triggered, cancelled or deleted", async () => {
	const created = await call(fallbackUser, "POST", "/source-store/source/v2", { name: "run source", source: { type: "inline-rows" } });
	const sourceId = (await created.json()) as string;
	const added = await call(fallbackUser, "POST", "/build/add-extract", {
		datasetId: `ri.foundry.main.dataset.run-${crypto.randomUUID().slice(0, 8)}`,
		sourceId,
		extractName: "guarded",
		extractConfig: { sourceAdapter: { obj: "t" } },
	});
	const extractRid = (await added.json()) as string;
	expect((await call(fallbackUser, "POST", `/extract-store/extract/${extractRid}/runner`, { kind: "inline-rows", config: { rows: [{ id: 1 }] } })).status).toBe(200);
	const before = files.length;
	expect((await call(member, "POST", `/extract-store/extract/${extractRid}/run`, { wait: true })).status).toBe(403);
	expect((await call(member, "POST", `/build/trigger/${extractRid}`)).status).toBe(403);
	expect((await call(member, "DELETE", `/build/delete-extract/${extractRid}`)).status).toBe(403);
	expect(files.length).toBe(before);
	const owned = await call(fallbackUser, "POST", `/extract-store/extract/${extractRid}/run`, { wait: true });
	expect((await owned.json()).status).toBe("SUCCEEDED");
	expect(files.length).toBe(before + 1);
	expect((await call(fallbackUser, "DELETE", `/build/delete-extract/${extractRid}`)).status).toBe(200);
});

test("adding an extract needs access to its source and dataset and leaves its creator able to edit it", async () => {
	const authorName = `extract-author-${crypto.randomUUID().slice(0, 8)}`;
	const author = { ...member, id: crypto.randomUUID(), username: authorName };
	const outsider = { ...member, id: crypto.randomUUID(), username: `${authorName}-outsider` };
	setOrganizationMembers(createOrganization(`${authorName}-a`).rid, [author.id]);
	setOrganizationMembers(createOrganization(`${authorName}-b`).rid, [outsider.id]);
	const datasetId = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	claim(datasetId, "dataset", author);
	const extractConfig = { sourceAdapter: { obj: "t" } };
	const add = (user: typeof fallbackUser, sourceId: string, target: string) =>
		call(user, "POST", "/build/add-extract?branchName=master", { datasetId: target, sourceId, extractName: "authored", extractConfig });

	const ownSource = (await (await call(author, "POST", "/source-store/source/v2", { name: authorName, source: { type: "inline-rows" } })).json()) as string;
	const otherSource = (await (await call(outsider, "POST", "/source-store/source/v2", { name: `${authorName}-other`, source: { type: "inline-rows" } })).json()) as string;
	const before = ((await kvGet<unknown[]>("magritte-coordinator", "extracts")) ?? []).length;
	expect((await add(outsider, ownSource, `ri.foundry.main.dataset.${crypto.randomUUID()}`)).status).toBe(403);
	expect((await add(outsider, otherSource, datasetId)).status).toBe(403);
	expect(((await kvGet<unknown[]>("magritte-coordinator", "extracts")) ?? []).length).toBe(before);

	const added = await add(author, ownSource, datasetId);
	expect(added.status).toBe(200);
	const extractRid = (await added.json()) as string;
	expect((await call(outsider, "PUT", `/extract-store/extract/${extractRid}`, { extractName: "taken" })).status).toBe(403);
	expect((await call(author, "PUT", `/extract-store/extract/${extractRid}`, { extractName: "renamed" })).status).toBe(200);
	const stored = await (await call(author, "GET", `/extract-store/extract/${extractRid}`)).json();
	expect(stored).toMatchObject({ extractName: "renamed", sourceId: ownSource, datasetId, branchName: "master" });
	expect((await call(author, "DELETE", `/build/delete-extract/${extractRid}`)).status).toBe(200);
	expect((await call(author, "GET", `/extract-store/extract/${extractRid}`)).status).toBe(404);
});

test("creating or repointing a stored extract needs read on its source and write on its dataset", async () => {
	const name = `extract-store-${crypto.randomUUID().slice(0, 8)}`;
	const author = { ...member, id: crypto.randomUUID(), username: name };
	const outsider = { ...member, id: crypto.randomUUID(), username: `${name}-outsider` };
	setOrganizationMembers(createOrganization(`${name}-a`).rid, [author.id]);
	setOrganizationMembers(createOrganization(`${name}-b`).rid, [outsider.id]);
	const datasetOf = (owner: typeof member) => {
		const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
		claim(rid, "dataset", owner);
		return rid;
	};
	const sourceOf = async (owner: typeof member) =>
		(await (await call(owner, "POST", "/source-store/source/v2", { name: owner.username, source: { type: "inline-rows" } })).json()) as string;
	const [authorDataset, outsiderDataset] = [datasetOf(author), datasetOf(outsider)];
	const [authorSource, outsiderSource] = [await sourceOf(author), await sourceOf(outsider)];
	const create = (sourceId: string, datasetId: string) => call(outsider, "POST", "/extract-store/extract", { extractName: "stored", sourceId, datasetId });
	const count = async () => ((await kvGet<unknown[]>("magritte-coordinator", "extracts")) ?? []).length;
	const before = await count();
	expect((await create(authorSource, outsiderDataset)).status).toBe(403);
	expect((await create(outsiderSource, authorDataset)).status).toBe(403);
	expect(await count()).toBe(before);

	const created = await create(outsiderSource, outsiderDataset);
	expect(created.status).toBe(200);
	const path = `/extract-store/extract/${await created.json()}`;
	expect((await call(outsider, "PUT", path, { extractName: "taken", sourceId: authorSource })).status).toBe(403);
	expect((await call(outsider, "PUT", path, { extractName: "taken", datasetId: authorDataset })).status).toBe(403);
	expect(await (await call(outsider, "GET", path)).json()).toMatchObject({ extractName: "stored", sourceId: outsiderSource, datasetId: outsiderDataset });
	const next = datasetOf(outsider);
	expect((await call(outsider, "PUT", path, { extractName: "moved", datasetId: next })).status).toBe(200);
	expect(await (await call(outsider, "GET", path)).json()).toMatchObject({ extractName: "moved", sourceId: outsiderSource, datasetId: next });
});

test("a viewer of a dataset cannot create an extract that writes to it", async () => {
	const users = await Promise.all(["viewer", "editor"].map((name) => createUser({ username: `extract-${name}-${crypto.randomUUID().slice(0, 8)}` })));
	const [viewer, editor] = users.map((user) => ({ ...member, id: user.id, username: user.username }));
	const datasetId = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const at = new Date().toISOString();
	resources.push({ rid: datasetId, name: datasetId, type: "dataset", parent: "ri.compass.main.folder.0", createdBy: fallbackUser.id, createdAt: at, updatedAt: at });
	state.roleGrants[datasetId] = [
		{ role: "compass:view", principal: { type: "USER", id: viewer.id } },
		{ role: "compass:edit", principal: { type: "USER", id: editor.id } },
	];
	try {
		const statuses = await Promise.all([viewer, editor].map(async (user) => (await call(user, "POST", "/extract-store/extract", { extractName: "stored", datasetId })).status));
		expect(statuses).toEqual([403, 200]);
	} finally {
		delete state.roleGrants[datasetId];
		resources.splice(resources.findIndex((item) => item.rid === datasetId), 1);
	}
});

test("running extracts of an agent are listed only for the agent owner and the source owner", async () => {
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const kind = `running-authz-${crypto.randomUUID()}` as Parameters<typeof registerKind>[0]["id"];
	registerKind({
		id: kind,
		name: "running authz",
		description: "waits until released",
		configFields: [],
		pull: async () => {
			started.resolve();
			await release.promise;
			return [{ id: 1 }];
		},
	});
	const stranger = { ...member, id: crypto.randomUUID(), username: "extract-stranger" };
	const agent = (await (await call(fallbackUser, "POST", "/agents", { name: "shared runner" })).json()) as { rid: string };
	const source = (await (await call(member, "POST", "/sources", { name: "private", sourceType: kind, agentRids: [agent.rid] })).json()) as { rid: string };
	const extractRid = `ri.magritte.main.extract.${crypto.randomUUID()}`;
	expect((await call(fallbackUser, "POST", `/extract-store/extract/${extractRid}/runner`, { name: "private", sourceRid: source.rid, kind, config: {} })).status).toBe(200);
	expect((await call(fallbackUser, "POST", `/extract-store/extract/${extractRid}/run`, {})).status).toBe(200);
	await started.promise;
	const running = async (user: typeof fallbackUser) =>
		((await (await call(user, "GET", `/extract-status/agent/${agent.rid}/running-only`)).json()) as { trackingInfo: { extractId: string } }[]).map((item) => item.trackingInfo.extractId);
	try {
		expect(await running(fallbackUser)).toEqual([extractRid]);
		expect(await running(member)).toEqual([extractRid]);
		expect(await running(stranger)).toEqual([]);
	} finally {
		release.resolve();
	}
	let removed = await call(fallbackUser, "DELETE", `/build/delete-extract/${extractRid}`);
	while (removed.status === 409) {
		await Bun.sleep(50);
		removed = await call(fallbackUser, "DELETE", `/build/delete-extract/${extractRid}`);
	}
	expect(removed.status).toBe(200);
});
