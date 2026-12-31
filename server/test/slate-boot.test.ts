import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildStaticAssetMap } from "../lib/static-assets";
import slate from "../services/slate";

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

test("static asset map resolves staticUrl to casUrl from shell manifests", () => {
	const dir = mkdtempSync(join(tmpdir(), "slate-shells-"));
	try {
		const manifest = [
			{
				scripts: [{ staticUrl: "/slate/slate.js", casUrl: "abc.js" }],
				styles: [{ staticUrl: "/slate/slate.css", casUrl: "def.css" }],
			},
		];
		const escaped = JSON.stringify(manifest).replaceAll('"', "&quot;");
		writeFileSync(
			join(dir, "slate.html"),
			`<meta name="x-workspace-entry-manifests" content="${escaped}">`,
		);
		writeFileSync(join(dir, "ignored.txt"), "x-workspace-entry-manifests");
		const map = buildStaticAssetMap(dir);
		expect(map.get("/slate/slate.js")).toBe("abc.js");
		expect(map.get("/slate/slate.css")).toBe("def.css");
		expect(map.size).toBe(2);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test("static asset map is empty when the shells directory is missing", () => {
	expect(buildStaticAssetMap(join(tmpdir(), "slate-missing-shells")).size).toBe(
		0,
	);
});

test("slate boot endpoints return the shapes the client parses", async () => {
	const user = await (await request("/users/me")).json();
	expect(user.roles).toContain("ROLE_EDITOR");
	expect(await (await request("/config")).json()).toEqual({ instance: "main" });
	const groups = await (await request("/templates/all")).json();
	expect(groups[0].templates[0].id).toBe("blank-application");
	expect(Array.isArray(await (await request("/function-libraries/list")).json())).toBe(true);
	expect(Array.isArray(await (await request("/data-sources/abc")).json())).toBe(true);
	const editors = await (await request("/current-users/abc")).json();
	expect(Array.isArray(editors)).toBe(true);
	expect(editors[0].roles).toContain("ROLE_EDITOR");
});


test("slate user storage endpoints return object values", async () => {
	expect(await (await request("/application-user-storage/doc-1")).json()).toEqual({
		collapsedPanelIds: [],
		favoritePageIds: [],
		recentPageIds: [],
	});
	expect(
		await (
			await request("/application-user-storage/doc-1", "PUT", {
				favoritePageIds: ["home"],
			})
		).json(),
	).toEqual({});
	expect(await (await request("/application-user-storage/doc-1")).json()).toEqual({
		favoritePageIds: ["home"],
	});
});

test("document GET returns a full model with version headers", async () => {
	const created = await (
		await request("/documents", "POST", { name: "Slate boot shape" })
	).json();
	try {
		const response = await request(`/documents/${created.rid}`);
		const body = await response.json();
		expect(Array.isArray(body.model.functionLibraries)).toBe(true);
		expect(Array.isArray(body.model.datasetInfos)).toBe(true);
		expect(body.model.toolbar.height).toBe(40);
		expect(body.operationsCanWrite).toContain("slate:edit");
		expect(body.publishedVersion).toBeNull();
		expect(body.path).toBe("/Home/Slate boot shape");
		expect(body.pages).toEqual({});
		expect(body.queries).toEqual({});
		expect(body.partials).toEqual({});
		expect(response.headers.get("x-slate-document-version")).toBe("1");
		expect(response.headers.get("x-slate-document-name-url-escaped")).toBe(
			"Slate%20boot%20shape",
		);
	} finally {
		await request(`/documents/${created.rid}`, "DELETE");
	}
});
