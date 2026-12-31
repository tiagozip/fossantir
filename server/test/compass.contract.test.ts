import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
import compass from "../services/compass";
import { compassExtras } from "../services/compass-extras";

beforeAll(async () => {
	await loadServices();
});

const proj = "ri.compass.main.folder.proj-demo";
const home = "ri.compass.main.folder.home";

const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost/compass/api${path}`);
	const ctx = {
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	} as never;
	const res =
		(await compass.handle(ctx)) ?? (await compassExtras.handle(ctx));
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	return res;
};

test("POST /batch/resources/exist maps each rid to a boolean", async () => {
	const res = await call("/batch/resources/exist", "POST", {
		rids: [proj, "ri.compass.main.folder.nope-x"],
	});
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({
		[proj]: true,
		"ri.compass.main.folder.nope-x": false,
	});
});

test("POST /batch/paths maps each rid to its slash path", async () => {
	const res = await call("/batch/paths", "POST", { rids: [proj] });
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({ [proj]: "/Home/Demo Project" });
});

test("POST /batch/resources/ancestors returns the chain from the root to the parent", async () => {
	const body = (await (
		await call("/batch/resources/ancestors", "POST", { rids: [proj] })
	).json()) as Record<string, Array<{ rid: string; type: string }>>;
	const chain = body[proj];
	expect(Array.isArray(chain)).toBe(true);
	expect(chain[0].rid).toBe("ri.compass.main.folder.0");
	expect(chain.at(-1)?.rid).toBe(home);
	for (const ancestor of chain) expect(typeof ancestor.type).toBe("string");
});

test("POST /batch/resources/parents returns the parent of each rid under parentMap", async () => {
	const res = await call("/batch/resources/parents", "POST", { rids: [proj] });
	const body = (await res.json()) as {
		parentMap: Record<string, { rid: string; type: string }>;
	};
	expect(body.parentMap[proj].rid).toBe(home);
	expect(body.parentMap[proj].type).toBe("folder");
});

test("GET /autosave returns the enclosing project of a rid", async () => {
	const res = await call(`/autosave?rid=${proj}`);
	expect(res.status).toBe(200);
	const body = (await res.json()) as { rid: string; type: string };
	expect(body.rid).toBe(proj);
	expect(body.type).toBe("project");
});

test("GET /favorites-migrated answers with a bare boolean", async () => {
	const res = await call("/favorites-migrated");
	expect(await res.json()).toBe(true);
});

test("POST /search returns hits as objects with a result and the matching rid", async () => {
	const res = await call("/search", "POST", { text: "demo" });
	expect(res.status).toBe(200);
	const hits = (await res.json()) as Array<{ result: { rid: string; name: string } }>;
	expect(Array.isArray(hits)).toBe(true);
	expect(hits.some((hit) => hit.result.rid === proj)).toBe(true);
	for (const hit of hits) expect(typeof hit.result.name).toBe("string");
});

test("POST /batch/categories and /batch/tags return an empty map for unknown rids", async () => {
	for (const path of ["/batch/categories", "/batch/tags"]) {
		const res = await call(path, "POST", { rids: ["ri.nope.unknown.1"] });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({});
	}
});

test("PUT /batch/tags/resources returns an empty tag list per resource", async () => {
	const res = await call("/batch/tags/resources", "PUT", {
		resourceRids: [proj],
	});
	expect(await res.json()).toEqual({ [proj]: [] });
});

test("GET /linked-items/{rid} lists nothing for a resource with no links", async () => {
	const res = await call(`/linked-items/${proj}`);
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual([]);
});

test("GET /resources/{rid}/path-json returns the path as a JSON string", async () => {
	const res = await call(`/resources/${proj}/path-json`);
	expect(res.headers.get("content-type")).toContain("application/json");
	expect(await res.json()).toBe("/Home/Demo Project");
});

test("POST /resources/{parentRid}/checkName reports whether a name is free", async () => {
	const free = await call(`/resources/${home}/checkName`, "POST", {
		name: "fresh-name-contract",
	});
	expect(await free.json()).toBe(true);
});

test("GET /registry/default-branch-name-json answers the default branch name", async () => {
	const res = await call("/registry/default-branch-name-json");
	expect(await res.json()).toBe("master");
});

test("PUT /batch/resources/status accepts a batch and answers 204", async () => {
	const res = await call("/batch/resources/status", "PUT", { rids: [proj] });
	expect(res.status).toBe(204);
});
const route = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/compass/api${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: value === undefined ? undefined : JSON.stringify(value),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("GET /shares answers an empty resources list", async () => {
	expect(await (await route("GET", "/shares")).json()).toEqual({ resources: [] });
});

test("GET hierarchy/resources/{rid}/project answers the owning project", async () => {
	const body = (await (await route("GET", `/hierarchy/resources/${proj}/project`)).json()) as {
		project: { resource: { rid: string; type: string } };
	};
	expect(body.project.resource.rid).toBe(proj);
	expect(body.project.resource.type).toBe("project");
});

test("GET folders/{rid}/all-children-rids lists every descendant rid as a string array", async () => {
	const rids = (await (await route("GET", `/folders/${proj}/all-children-rids`)).json()) as string[];
	expect(Array.isArray(rids)).toBe(true);
	for (const rid of rids) expect(rid).toMatch(/^ri\./);
});

test("POST batch/collections/children and collections/project answer maps keyed by rid", async () => {
	const children = await route("POST", "/batch/collections/children", { rids: [proj] });
	expect(children.status).toBe(200);
	expect(typeof (await children.json())).toBe("object");
	const project = (await (await route("POST", "/collections/project", { rids: [proj] })).json()) as Record<
		string,
		unknown[]
	>;
	expect(Array.isArray(project[proj])).toBe(true);
});

test("POST resources/batch/branches-by-name/v2 answers a branchesByName array", async () => {
	const body = (await (
		await route("POST", "/resources/batch/branches-by-name/v2", { requests: [] })
	).json()) as { branchesByName: unknown[] };
	expect(Array.isArray(body.branchesByName)).toBe(true);
});

test("PUT branches-for-resources lists branches for each resource", async () => {
	const body = (await (
		await route("PUT", "/branches-for-resources", { resourceRids: [proj] })
	).json()) as Record<string, Array<{ rid: string; name: string; resourceRid: string }>>;
	expect(body[proj].length).toBeGreaterThan(0);
	expect(body[proj][0].resourceRid).toBe(proj);
	expect(typeof body[proj][0].name).toBe("string");
});

test("POST batch/projectFileSystemId answers a ridToFileSystemId map", async () => {
	const body = (await (
		await route("POST", "/batch/projectFileSystemId", { projectRids: [proj] })
	).json()) as { ridToFileSystemId: Record<string, string> };
	expect(typeof body.ridToFileSystemId).toBe("object");
});

test("PUT hierarchy/v2 batch projects and resources/projects map each rid", async () => {
	const projects = (await (
		await route("PUT", "/hierarchy/v2/batch/projects", { rids: [proj] })
	).json()) as Record<string, { resource: { rid: string } }>;
	expect(projects[proj].resource.rid).toBe(proj);
	const owning = (await (
		await route("PUT", "/hierarchy/v2/batch/resources/projects", { rids: [proj] })
	).json()) as Record<string, string>;
	expect(owning[proj]).toBe(proj);
});

test("POST user-history batch/recently-viewed answers an empty object", async () => {
	const res = await route("POST", "/user-history/batch/recently-viewed", { rids: [proj] });
	expect(res.status).toBe(200);
	expect(await res.json()).toEqual({});
});

test("GET trash/{projectRid}/permanently-deleted-rids answers a page of values", async () => {
	const body = (await (
		await route("GET", `/trash/${proj}/permanently-deleted-rids`)
	).json()) as { values: unknown[]; nextPageToken: unknown };
	expect(Array.isArray(body.values)).toBe(true);
	expect(body.nextPageToken).toBeNull();
});

test("POST shares/links/hasShareLink answers null when the resource has no share link", async () => {
	const res = await route("POST", `/shares/links/hasShareLink/${proj}`, {});
	expect(await res.json()).toBeNull();
});

test("POST aggregate-field answers an array of aggregates", async () => {
	const body = (await (
		await route("POST", "/aggregate-field", { field: "type", text: "" })
	).json()) as unknown[];
	expect(Array.isArray(body)).toBe(true);
});
