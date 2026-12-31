import { expect, test } from "bun:test";
import { state } from "../lib/compass-state";
import { byRid } from "../lib/store";
import compass from "../services/compass";
import { compassExtras } from "../services/compass-extras";
import { compassRoles } from "../services/compass-roles";

const call = async (
	path: string,
	method = "GET",
	body: unknown = {},
	service = "compass",
) => {
	const url = new URL(`http://localhost${path}`);
	const ctx = {
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => body,
	} as never;
	const res =
		service === "roles"
			? await compassRoles.handle(ctx)
			: (await compass.handle(ctx)) ?? (await compassExtras.handle(ctx));
	if (!res) throw new Error(`unhandled ${method} ${path}`);
	return res;
};

test("root rid is ri.compass.main.folder.0 and aliases ri.compass.main.folder.root", async () => {
	const root0 = await (
		await call("/compass/api/resources/ri.compass.main.folder.0")
	).json();
	expect(root0.rid).toBe("ri.compass.main.folder.0");
	const rootAlias = await (
		await call("/compass/api/resources/ri.compass.main.folder.root")
	).json();
	expect(rootAlias.rid).toBe("ri.compass.main.folder.root");
	expect(byRid("ri.compass.main.folder.0")?.rid).toBe(
		"ri.compass.main.folder.0",
	);
	expect(byRid("ri.compass.main.folder.root")?.rid).toBe(
		"ri.compass.main.folder.0",
	);
});

test("GET /folders/{rid}/children supports decoration, filter, resourceTypeFilter, limit and pageToken", async () => {
	const home = "ri.compass.main.folder.home";
	const project = "ri.compass.main.folder.proj-demo";

	const page1 = await (
		await call(
			`/compass/api/folders/${project}/children?decoration=longDescription&resourceTypeFilter=NORMAL_RESOURCE&limit=1`,
		)
	).json();
	expect(page1.values.length).toBe(1);
	expect(typeof page1.values[0].longDescription).toBe("string");
	expect(page1.nextPageToken).toBe("1");

	const page2 = await (
		await call(
			`/compass/api/folders/${project}/children?limit=1&pageToken=${page1.nextPageToken}`,
		)
	).json();
	expect(page2.values.length).toBe(1);
	expect(page2.values[0].rid).not.toBe(page1.values[0].rid);

	const filtered = await (
		await call(`/compass/api/folders/${home}/children?filter=project`)
	).json();
	expect(
		filtered.values.every(
			(item: { isProject: boolean }) => item.isProject === true,
		),
	).toBe(true);
});

test("favorites CRUD and GET /compass/api/favorites", async () => {
	const rid = "ri.compass.main.folder.proj-demo";
	const addRes = await call("/compass/api/favorites", "POST", [rid]);
	expect(addRes.status).toBe(204);

	const favs = await (
		await call("/compass/api/favorites?decoration=longDescription")
	).json();
	const found = favs.find((item: { rid: string }) => item.rid === rid);
	expect(found).toBeDefined();
	expect(found.favorite).toBe(true);
	expect(typeof found.longDescription).toBe("string");

	const tsFavs = await (await call("/compass/api/timestamped-favorites")).json();
	expect(tsFavs.some((item: { rid: string }) => item.rid === rid)).toBe(true);

	const delRes = await call("/compass/api/favorites", "DELETE", [rid]);
	expect(delRes.status).toBe(204);
	const afterFavs = await (await call("/compass/api/favorites")).json();
	expect(afterFavs.some((item: { rid: string }) => item.rid === rid)).toBe(
		false,
	);
});

test("collections, collections/children and categories for data catalog", async () => {
	const cats = await (await call("/compass/api/categories")).json();
	expect(Array.isArray(cats.values)).toBe(true);
	expect(cats.values.length).toBeGreaterThan(0);

	const colName = `Catalog Col ${crypto.randomUUID().slice(0, 6)}`;
	const createdRid = await (
		await call("/compass/api/collections", "POST", {
			name: colName,
			shortDescription: "test collection",
		})
	).json();
	expect(typeof createdRid).toBe("string");

	const cols = await (await call("/compass/api/collections")).json();
	const col = cols.values.find(
		(item: { rid: string }) => item.rid === createdRid,
	);
	expect(col?.name).toBe(colName);
	expect(Array.isArray(col?.securedProperties?.requiredCategories)).toBe(true);

	const targetRid = "ri.compass.main.folder.proj-demo";
	await call(`/compass/api/collections/resources/${targetRid}`, "PUT", {
		collectionDiff: { [createdRid]: "ADD" },
	});

	const children = await (
		await call("/compass/api/collections/children")
	).json();
	const child = children.values.find(
		(item: { rid: string }) => item.rid === targetRid,
	);
	expect(child).toBeDefined();
	expect(typeof child.collections[createdRid]).toBe("number");
});

test("GET /compass/api/registry/uploaders returns uploader rules", async () => {
	const uploaders = await (
		await call("/compass/api/registry/uploaders")
	).json();
	expect(Array.isArray(uploaders)).toBe(true);
	expect(uploaders.length).toBe(7);
	expect(
		uploaders.some(
			(u: { url: string; type: string }) =>
				u.url === "/blobster/api/salt" && u.type === "fallback",
		),
	).toBe(true);
});

test("trash, tags, branches, namespaces and project-role endpoints", async () => {
	const catRid = state.categories[0].rid;
	const tagName = `Tag-${crypto.randomUUID().slice(0, 6)}`;
	const tag = await (
		await call(`/compass/api/categories/${catRid}/tags`, "POST", {
			name: tagName,
		})
	).json();
	expect(tag.name).toBe(tagName);

	const projectRid = "ri.compass.main.folder.proj-demo";
	const tagged = await (
		await call(`/compass/api/tags/resources/${projectRid}`, "PUT", {
			tagsDiff: { [tag.rid]: "ADD" },
		})
	).json();
	expect(tagged).toContain(tag.rid);

	const branch = await (
		await call(`/compass/api/resources/${projectRid}/branch/dev`, "POST", {
			name: "dev",
		})
	).json();
	expect(branch.name).toBe("dev");

	const rolesAll = await (
		await call("/multipass/api/roles/v2/all", "GET", {}, "roles")
	).json();
	expect(rolesAll.roles["compass:manage"]).toBeDefined();

	const resourceRoles = await (
		await call("/compass/api/roles", "POST", { rids: [projectRid] })
	).json();
	expect(resourceRoles.resourceRolesResultMap[projectRid]).toBeDefined();

	const nsMap = await (
		await call("/compass/api/hierarchy/v2/batch/namespaces", "PUT", [
			"ri.compass.main.folder.home",
		])
	).json();
	expect(nsMap["ri.compass.main.folder.home"]?.rid).toBe(
		"ri.compass.main.folder.home",
	);
});
