import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { type Resource, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { mediaItems } from "../services/mio";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.aam-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let owner: CurrentUser;
let viewer: CurrentUser;
let outsider: CurrentUser;

const person = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `aam-${name}-${suffix}`, isAdmin: false });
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

test("agent document extraction returns the stored file's own text and 404s for unknown files", async () => {
	const setRid = `ri.mio.main.media-set.aam-${suffix}`;
	add(setRid, "media-set", project, owner.id);
	const store = (mediaItemRid: string, mimeType: string, text: string) =>
		mediaItems.get(setRid)?.set(mediaItemRid, { mediaItemRid, path: mediaItemRid, mimeType, createdAt: new Date().toISOString(), createdBy: owner.id, bytes: new TextEncoder().encode(text).buffer as ArrayBuffer });
	mediaItems.set(setRid, new Map());
	const note = `ri.mio.main.media-item.aam-note-${suffix}`;
	const binary = `ri.mio.main.media-item.aam-binary-${suffix}`;
	store(note, "text/plain", "first page\fsecond page");
	store(binary, "application/octet-stream", "raw");
	const base = `/aip-agents/api/media/${setRid}/documents`;
	const extract = (user: CurrentUser, item: string) => call(user, "GET", `${base}/${item}/extract-document`);
	const content = { type: "unstructured", unstructured: { text: "first page\nsecond page" } };
	expect((await (await extract(viewer, note)).json()).content).toEqual(content);
	expect((await (await call(viewer, "GET", `${base}/${note}/get-document-extraction-mode`)).json()).extractionMode.type).toBe("unstructured");
	expect((await extract(viewer, `ri.mio.main.media-item.missing-${suffix}`)).status).toBe(404);
	expect((await call(viewer, "GET", `${base}/missing/get-document-extraction-mode`)).status).toBe(404);
	expect(await (await extract(viewer, binary)).json()).toMatchObject({ errorCode: "FAILED_PRECONDITION", errorName: "Default:FailedPrecondition" });
	expect((await extract(outsider, note)).status).toBe(403);
	const submitted = await (await call(owner, "PUT", "/aip-agents/api/media/documents/submit-for-semantic-search", {
		mediaReferences: [note, `ri.mio.main.media-item.missing-${suffix}`].map((mediaItemRid) => ({ mimeType: "text/plain", reference: { type: "mediaSetItem", mediaSetItem: { mediaSetRid: setRid, mediaItemRid } } })),
	})).json();
	expect(submitted.documents).toEqual([`${setRid}:${note}`]);
	expect((await (await extract(viewer, note)).json()).content).toEqual(content);
	mediaItems.delete(setRid);
});

test("temporary media text stays with its uploader", async () => {
	const mediaItemRid = `ri.mio.main.media-item.${crypto.randomUUID()}`;
	const { mediaItems } = await import("../services/mio");
	const { currentUser, userContext } = await import("../lib/current-user");
	const uploader = currentUser();
	if (!mediaItems.has("temporary")) mediaItems.set("temporary", new Map());
	mediaItems.get("temporary")?.set(mediaItemRid, { mediaItemRid, path: "note.txt", mimeType: "text/plain", createdAt: new Date().toISOString(), createdBy: uploader.id, bytes: new TextEncoder().encode("private note").buffer as ArrayBuffer });
	const { default: agents } = await import("../services/aip-agents");
	const extract = async () => {
		const url = new URL(`http://localhost/aip-agents/api/media/temporary/documents/${mediaItemRid}/extract-document`);
		return agents.handle({ path: url.pathname, url, method: "POST", req: new Request(url, { method: "POST" }), body: async () => ({}) });
	};
	expect(((await (await extract())?.json()) as { content: unknown }).content).toEqual({ type: "unstructured", unstructured: { text: "private note" } });
	const refused = await userContext.run({ ...uploader, id: crypto.randomUUID(), isAdmin: false }, extract);
	expect(refused?.status).toBe(404);
	mediaItems.get("temporary")?.delete(mediaItemRid);
});
