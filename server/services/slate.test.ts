import { expect, test } from "bun:test";
import { kvGet } from "../db";
import slate from "./slate";

const request = async (path: string, method = "GET", data?: object) => {
	const url = new URL(`http://localhost/slate/api${path}`);
	const req = new Request(url, {
		method,
		...(data ? { body: JSON.stringify(data) } : {}),
	});
	const response = await slate.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: async () => data ?? {},
	});
	if (!response) throw new Error(`Unhandled Slate request: ${method} ${path}`);
	return response;
};

test("created documents appear in every collection and disappear after deletion", async () => {
	const created = await (
		await request("/documents", "POST", { name: "Slate list regression" })
	).json();
	try {
		for (const path of [
			"/documents",
			"/applications",
			"/v2",
			"/documents/search",
			"/documents/list",
		]) {
			const result = await (await request(path)).json();
			expect(Array.isArray(result) ? result : result.documents).toContainEqual(
				created,
			);
		}
		await request(`/documents/${created.rid}`, "PATCH", {
			name: "Renamed Slate document",
		});
		expect(
			(await (await request("/documents")).json()).find(
				(document: { rid: string }) => document.rid === created.rid,
			).name,
		).toBe("Renamed Slate document");
	} finally {
		await request(`/documents/${created.rid}`, "DELETE");
	}
	expect((await request(`/documents/${created.rid}`)).status).toBe(404);
	expect(await (await request("/documents")).json()).not.toContainEqual(
		created,
	);
});

test("client creation and permalink resolution return plain text and accept locator IDs", async () => {
	const permalink = `slate-test-${crypto.randomUUID()}`;
	const query = new URLSearchParams({
		documentName: "Orders dashboard",
		parentRid: "ri.compass.main.folder.demo",
		permalink,
		documentVisibility: "PUBLIC",
	});
	const created = await request(`/documents?${query}`, "POST", {});
	expect(created.headers.get("content-type")).toStartWith("text/plain");
	const id = await created.text();
	try {
		const doc = await (await request(`/documents/${id}`)).json();
		expect(doc.name).toBe("Orders dashboard");
		expect(doc.parent).toBe("ri.compass.main.folder.demo");
		expect(doc.visibility).toBe("PUBLIC");
		for (const documentId of [id, doc.rid]) {
			const response = await request(`/documents/${documentId}/permalink`);
			expect(response.headers.get("content-type")).toStartWith("text/plain");
			expect(await response.text()).toBe(permalink);
		}
		const resolved = await request(`/permalinks/${permalink}`);
		expect(resolved.headers.get("content-type")).toStartWith("text/plain");
		expect(await resolved.text()).toBe(id);
		expect((await request(`/documents?${query}`, "POST", {})).status).toBe(409);
	} finally {
		await request(`/documents/${id}`, "DELETE");
	}
	expect((await request(`/permalinks/${permalink}`)).status).toBe(404);
});

test("document bodies and visibility persist in kv storage and latestVersion includes lastModifiedDate", async () => {
	const created = await (
		await request("/documents", "POST", {
			name: "Persistent Slate doc",
			documentVisibility: "ORGANIZATION",
		})
	).json();
	const rid = created.rid;
	try {
		const updated = await (
			await request(`/documents/${rid}`, "PUT", {
				name: "Persistent Slate doc",
				documentVisibility: "TEAM",
				pages: { home: { id: "home" } },
				routes: { root: { pageId: "home" } },
				queries: { orders: { type: "sql" } },
				partials: { banner: { id: "banner" } },
				model: {
					canvas: { children: [{ id: "widget-1" }] },
					variables: { region: { type: "string" } },
				},
			})
		).json();
		expect(updated.visibility).toBe("TEAM");
		expect(updated.pages.home.id).toBe("home");
		expect(updated.model.canvas.children).toEqual([{ id: "widget-1" }]);
		expect(updated.latestVersion).toBe(2);

		const latest = await (await request(`/documents/${rid}/latestVersion`)).json();
		expect(latest.version).toBe(2);
		expect(latest.name).toBe("Persistent Slate doc");
		expect(new Date(latest.lastModifiedDate).toString()).not.toBe("Invalid Date");

		const persisted = await kvGet<any[]>("slate", "documents");
		const stored = persisted?.find((entry) => entry.rid === rid);
		expect(stored?.visibility).toBe("TEAM");
		expect(stored?.body.pages.home.id).toBe("home");
		expect(stored?.body.model.canvas.children).toEqual([{ id: "widget-1" }]);
	} finally {
		await request(`/documents/${rid}`, "DELETE");
	}
});

test("templates, function libraries and data sources return non-empty arrays", async () => {
	const templates = await (await request("/templates")).json();
	expect(Array.isArray(templates)).toBe(true);
	expect(templates.length).toBeGreaterThan(0);
	expect(templates[0].templates.length).toBeGreaterThan(0);

	const libraries = await (await request("/function-libraries/list")).json();
	expect(Array.isArray(libraries)).toBe(true);
	expect(libraries.length).toBeGreaterThan(0);
	expect(libraries[0].functions.length).toBeGreaterThan(0);

	const sources = await (await request(`/data-sources/${createdByUser()}`)).json();
	expect(Array.isArray(sources)).toBe(true);
	expect(sources.length).toBeGreaterThan(0);
});

const createdByUser = () => "ri.multipass.main.user.1";

test("data source deprecations are names and permissions patch per principal", async () => {
	const name = `slate-ds-${crypto.randomUUID()}`;
	expect(
		await (
			await request("/data-sources/some-document/view-mode-deprecations")
		).json(),
	).toEqual([]);
	const initial = await (await request(`/data-sources/${name}/permission`)).json();
	expect(initial[0].condition.type).toBe("UserCondition");
	expect(initial[0].operations).toEqual(["owner"]);
	const patched = await request(`/data-sources/${name}/patch`, "POST", [
		{
			roleGrant: { role: "viewer", principal: { id: "group-1", type: "GROUP" } },
			patchOperation: "ADD",
		},
		{
			roleGrant: {
				role: "owner",
				principal: { id: initial[0].condition.users[0], type: "USER" },
			},
			patchOperation: "REMOVE",
		},
	]);
	expect(patched.status).toBe(204);
	expect(await (await request(`/data-sources/${name}/permission`)).json()).toEqual([
		{ condition: { type: "GroupCondition", groups: ["group-1"] }, operations: ["viewer"] },
	]);
	expect(
		(await request(`/data-sources/${name}/patch`, "POST", { bad: 1 })).status,
	).toBe(400);
});
