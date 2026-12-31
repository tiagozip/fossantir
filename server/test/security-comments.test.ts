import { afterAll, beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { listOf, upgradeCommentsSubscription } from "../services/comments";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

let author: CurrentUser;
let editor: CurrentUser;
let manager: CurrentUser;
let outsider: CurrentUser;
let project: string;
let dataset: string;

const as = (user: { id: string; username: string }): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin: false,
});

const call = async (user: CurrentUser, method: string, path: string, data?: unknown, headers: Record<string, string> = {}) => {
	const url = new URL(`http://localhost/comments/api${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? headers : { "content-type": "application/json", ...headers },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

const post = async (user: CurrentUser, text: string) => {
	const response = await call(user, "POST", `/${dataset}/comments`, { content: { text } });
	expect(response.status).toBe(200);
	return (await response.json()).comment as { id: string; createdBy: { userId: string } };
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	const a = await createUser({ username: `sc-author-${suffix}`, isAdmin: false });
	const e = await createUser({ username: `sc-editor-${suffix}`, isAdmin: false });
	const m = await createUser({ username: `sc-manager-${suffix}`, isAdmin: false });
	const o = await createUser({ username: `sc-outsider-${suffix}`, isAdmin: false });
	author = as(a);
	editor = as(e);
	manager = as(m);
	outsider = as(o);
	const orgA = createOrganization(`sc-org-a-${suffix}`);
	const orgB = createOrganization(`sc-org-b-${suffix}`);
	setOrganizationMembers(orgA.rid, [a.id, e.id, m.id]);
	setOrganizationMembers(orgB.rid, [o.id]);
	project = `ri.compass.main.folder.sc-p-${suffix}`;
	dataset = `ri.foundry.main.dataset.sc-d-${suffix}`;
	const now = new Date().toISOString();
	resources.push({ rid: project, name: `sc-p-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: m.id, createdAt: now, updatedAt: now });
	resources.push({ rid: dataset, name: `sc-d-${suffix}`, type: "dataset", parent: project, createdBy: m.id, createdAt: now, updatedAt: now });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: m.id } },
		{ role: "compass:edit", principal: { type: "USER", id: a.id } },
		{ role: "compass:edit", principal: { type: "USER", id: e.id } },
	];
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("a user cannot post a comment as someone else with On-Behalf-Of", async () => {
	const response = await call(editor, "POST", `/${dataset}/comments`, { content: { text: "forged" } }, { "on-behalf-of": author.id });
	expect(response.status).toBe(200);
	const { comment } = await response.json();
	expect(comment.createdBy.userId).toBe(editor.id);
	expect(listOf(dataset).find((c) => c.id === comment.id)?.createdBy.userId).toBe(editor.id);
});

test("a user cannot react as someone else with On-Behalf-Of", async () => {
	const comment = await post(author, "react to me");
	const response = await call(editor, "POST", `/${dataset}/comments/${comment.id}/reactions`, { reaction: "x" }, { "on-behalf-of": author.id });
	expect(response.status).toBe(200);
	expect((await response.json()).comment.reactions.x).toEqual([editor.id]);
});

test("an editor cannot rewrite another user's comment", async () => {
	const comment = await post(author, "original text");
	const single = await call(editor, "PUT", `/${dataset}/comments/${comment.id}`, { content: { text: "rewritten" } });
	expect(single.status).toBe(403);
	const bulk = await call(editor, "PUT", `/${dataset}/comments`, { requests: { [comment.id]: { content: { text: "rewritten" } } } });
	expect(bulk.status).toBe(403);
	expect(listOf(dataset).find((c) => c.id === comment.id)?.content.text).toBe("original text");
});

test("an editor can still resolve another user's thread", async () => {
	const comment = await post(author, "please resolve");
	const response = await call(editor, "PUT", `/${dataset}/comments/${comment.id}`, { context: { resolved: true } });
	expect(response.status).toBe(200);
	expect(listOf(dataset).find((c) => c.id === comment.id)?.context).toEqual({ resolved: true });
});

test("an editor cannot delete another user's comment", async () => {
	const comment = await post(author, "keep me");
	const response = await call(editor, "DELETE", `/${dataset}/comments/${comment.id}`);
	expect(response.status).toBe(403);
	expect(listOf(dataset).some((c) => c.id === comment.id)).toBe(true);
});

test("authors edit and delete their own comments and managers moderate", async () => {
	const own = await post(author, "mine");
	const edited = await call(author, "PUT", `/${dataset}/comments/${own.id}`, { content: { text: "mine, edited" } });
	expect(edited.status).toBe(200);
	expect((await call(author, "DELETE", `/${dataset}/comments/${own.id}`)).status).toBe(204);
	expect(listOf(dataset).some((c) => c.id === own.id)).toBe(false);
	const other = await post(author, "moderate me");
	expect((await call(manager, "DELETE", `/${dataset}/comments/${other.id}`)).status).toBe(204);
	expect(listOf(dataset).some((c) => c.id === other.id)).toBe(false);
});

test("the comment subscription refuses a user who cannot read the resource", async () => {
	let upgraded = 0;
	const server = { upgrade: () => { upgraded += 1; return true; } };
	const request = (rid: string) => new Request(`http://localhost/comments/ws/subscriptions?resourceId=${encodeURIComponent(rid)}`);
	const refused = await userContext.run(outsider, () => upgradeCommentsSubscription(request(dataset), server));
	expect(refused?.status).toBe(404);
	expect(upgraded).toBe(0);
	const allowed = await userContext.run(author, () => upgradeCommentsSubscription(request(dataset), server));
	expect(allowed).toBeUndefined();
	expect(upgraded).toBe(1);
});
