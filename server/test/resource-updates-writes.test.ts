import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import carbon from "../services/carbon";

const rid = `ri.carbon.main.workspace.${crypto.randomUUID()}`;
const call = async (route: string, method: string, body?: unknown) => {
	const path = `/carbon-server/api${route}`;
	const url = new URL(path, "http://localhost");
	const init = body === undefined ? { method } : { method, body: JSON.stringify(body) };
	const response = await dispatch(new Request(url, init), url, path);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};
const update = (contentRid: string, toBeArchived = false) => ({ type: "archivableWelcomePageUpdateContent", archivableWelcomePageUpdateContent: { toBeArchived, welcomePageUpdateContent: { contentRid, resourceRid: rid, title: contentRid } } });

test("write and delete resource walkthroughs with optimistic concurrency", async () => {
	await loadServices();
	const { userLastSeen } = await (await call(`/resource-updates/${rid}`, "GET")).json();
	const active = `active-${crypto.randomUUID()}`;
	const body = { lastRead: userLastSeen, updates: [update(active), update(`archived-${rid}`, true), update(`second-${rid}`)] };
	expect((await call(`/resource-updates/${rid}/write`, "PUT", body)).status).toBe(204);
	expect((await call(`/resource-updates/${rid}/write`, "PUT", body)).status).toBe(409);
	const contentPath = `/resource-updates/${active}/content`;
	expect((await (await call(contentPath, "GET")).json()).content.title).toBe(active);
	const url = new URL(`/carbon-server/api${contentPath}`, "http://localhost");
	const carbonResponse = await carbon.handle({ path: url.pathname, url, method: "GET", req: new Request(url), body: async () => ({}) });
	if (!carbonResponse) throw new Error("Carbon content route was not handled");
	expect((await carbonResponse.json()).content.title).toBe(active);
	const resource = await (await call(`/resource-updates/${rid}`, "GET")).json();
	expect(resource.updates.welcomePage.map((el: {title: string}) => el.title)).toEqual([active, `second-${rid}`]);
	const unseen = await (await call(`/resource-updates/${rid}/new`, "POST", "1970-01-01T00:00:00Z")).json();
	expect(unseen.updates.welcomePage.map((el: {title: string}) => el.title)).toEqual([active, `second-${rid}`]);
	const seen = await (await call(`/resource-updates/${rid}/new`, "POST", "2100-01-01T00:00:00Z")).json();
	expect(seen.updates.welcomePage).toEqual([]);
	const revision = resource.userLastSeen;
	const replacement = update(active);
	replacement.archivableWelcomePageUpdateContent.welcomePageUpdateContent.title = "Revised title";
	expect((await call(`/resource-updates/${rid}/write`, "PUT", { lastRead: revision, updates: [replacement, update(`second-${rid}`)] })).status).toBe(204);
	const read = await call(contentPath, "GET");
	expect(read.status).toBe(200);
	expect((await read.json()).content.title).toBe("Revised title");
	const otherRid = `ri.carbon.main.workspace.${crypto.randomUUID()}`;
	const stolen = update(active);
	stolen.archivableWelcomePageUpdateContent.welcomePageUpdateContent.resourceRid = otherRid;
	expect((await call(`/resource-updates/${otherRid}/write`, "PUT", { updates: [stolen] })).status).toBe(409);
	expect((await call(`/resource-updates/${otherRid}/delete`, "DELETE", { contents: [active] })).status).toBe(204);
	expect((await call(`/resource-updates/${otherRid}/delete/all`, "DELETE")).status).toBe(204);
	expect((await (await call(contentPath, "GET")).json()).content.title).toBe("Revised title");
	const archived = (await (await call(`/resource-updates/${rid}/all`, "POST", { filterToArchivedOnly: true })).json()).updateElements;
	expect(archived).toHaveLength(1);
	expect(archived[0].type).toBe("welcomePageUpdateContent");
	expect(archived[0].welcomePageUpdateContent).toMatchObject({ title: `archived-${rid}`, archivedAt: expect.any(String) });
	expect((await call(`/resource-updates/${rid}/delete`, "DELETE", { contents: [active] })).status).toBe(204);
	expect((await call(contentPath, "GET")).status).toBe(404);
	expect((await (await call(`/resource-updates/${rid}`, "GET")).json()).updates.welcomePage.map((el: {title: string}) => el.title)).toEqual([`second-${rid}`]);
	expect((await call(`/resource-updates/${rid}/delete/all`, "DELETE")).status).toBe(204);
	expect((await (await call(`/resource-updates/${rid}/all`, "POST")).json()).updateElements).toEqual([]);
	expect((await call(`/resource-updates/${rid}/write`, "PUT", body)).status).toBe(409);
});

test("concurrent resources cannot claim the same content id", async () => {
	await loadServices();
	const contentRid = `shared-${crypto.randomUUID()}`;
	const rids = [crypto.randomUUID(), crypto.randomUUID()];
	const writes = rids.map((resourceRid) => call(`/resource-updates/${resourceRid}/write`, "PUT", {
		updates: [{ type: "archivableWelcomePageUpdateContent", archivableWelcomePageUpdateContent: { toBeArchived: false, welcomePageUpdateContent: { contentRid, resourceRid } } }],
	}));
	const responses = await Promise.all(writes);
	expect(responses.map((response) => response.status).sort()).toEqual([204, 409]);
	const content = await (await call(`/resource-updates/${contentRid}/content`, "GET")).json();
	expect(content.content.resourceRid).toBe(rids[responses.findIndex((response) => response.status === 204)]);
});
