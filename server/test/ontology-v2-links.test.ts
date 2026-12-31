import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

const ontology = "ri.ontology.main.ontology.fossantir";
const linksUrl = (origin: string, path: string) =>
	`${origin}/api/v2/ontologies/${ontology}/objects/${path}`;

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

const get = (path: string) =>
	fetch(linksUrl(server.origin, path), { headers: { cookie } });

beforeAll(async () => {
	server = await startServer("fossantir_sa_ontology_v2_links_run", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "admin password",
	});
	cookie = (await login(server.origin, "admin", "admin password")).cookie;
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

test("one-to-many link lists the many side with a page token", async () => {
	const res = await get("airports/LHR/links/tracked_assets?pageSize=2");
	expect(res.status).toBe(200);
	const body = (await res.json()) as {
		data: { __apiName: string; __primaryKey: string }[];
		nextPageToken: string | null;
	};
	expect(body.data.length).toBe(2);
	expect(body.nextPageToken).toBe("2");
	for (const object of body.data) expect(object.__apiName).toBe("tracked_assets");
	expect(body.data.map((object) => object.__primaryKey)).toContain("1");

	const next = (await (
		await get("airports/LHR/links/tracked_assets?pageSize=2&pageToken=2")
	).json()) as { data: { __primaryKey: string }[] };
	expect(next.data.length).toBe(2);
	expect(next.data.map((object) => object.__primaryKey)).not.toContain("1");
});

test("select limits the properties returned for list reads", async () => {
	const res = await get(
		"airports/LHR/links/tracked_assets?pageSize=1&select=name",
	);
	const body = (await res.json()) as { data: Record<string, unknown>[] };
	expect(Object.keys(body.data[0]).sort()).toEqual(
		["__apiName", "__primaryKey", "__title", "name"].sort(),
	);
});

test("orderBy sorts the linked list", async () => {
	const asc = (await (
		await get("airports/LHR/links/tracked_assets?pageSize=50&orderBy=asset_id:asc")
	).json()) as { data: { __primaryKey: string }[] };
	const desc = (await (
		await get("airports/LHR/links/tracked_assets?pageSize=50&orderBy=asset_id:desc")
	).json()) as { data: { __primaryKey: string }[] };
	const keys = asc.data.map((object) => object.__primaryKey);
	expect(keys.length).toBeGreaterThan(1);
	expect([...desc.data.map((object) => object.__primaryKey)]).toEqual(
		[...keys].reverse(),
	);
});

test("many-to-one link returns the single object on the one side", async () => {
	const res = await get("tracked_assets/1/links/airport");
	expect(res.status).toBe(200);
	const body = (await res.json()) as {
		data: { __apiName: string; __primaryKey: string }[];
		nextPageToken: string | null;
	};
	expect(body.data.map((object) => [object.__apiName, object.__primaryKey])).toEqual([
		["airports", "LHR"],
	]);
	expect(body.nextPageToken).toBeNull();
});

test("single linked object read returns the object directly", async () => {
	const res = await get("airports/LHR/links/tracked_assets/1");
	expect(res.status).toBe(200);
	const body = (await res.json()) as { __apiName: string; __primaryKey: string };
	expect(body.__apiName).toBe("tracked_assets");
	expect(body.__primaryKey).toBe("1");
});

test("single linked object read on the many-to-one side", async () => {
	const res = await get("tracked_assets/1/links/airport/LHR");
	expect(res.status).toBe(200);
	expect(((await res.json()) as { __primaryKey: string }).__primaryKey).toBe("LHR");
});

test("single linked object read 404s when the two objects are not linked", async () => {
	const res = await get("airports/LHR/links/tracked_assets/2");
	expect(res.status).toBe(404);
	expect(((await res.json()) as { errorName: string }).errorName).toBe(
		"LinkedObjectNotFound",
	);
});

test("single linked object read 404s for an object that does not exist", async () => {
	const res = await get("airports/LHR/links/tracked_assets/does-not-exist");
	expect(res.status).toBe(404);
	expect(((await res.json()) as { errorName: string }).errorName).toBe(
		"LinkedObjectNotFound",
	);
});

test("unknown link type 404s with LinkTypeNotFound", async () => {
	const res = await get("airports/LHR/links/not_a_link");
	expect(res.status).toBe(404);
	expect(((await res.json()) as { errorName: string }).errorName).toBe(
		"LinkTypeNotFound",
	);
});

test("link type on the wrong object type 404s with LinkTypeNotFound", async () => {
	const res = await get("airports/LHR/links/airport");
	expect(res.status).toBe(404);
	expect(((await res.json()) as { errorName: string }).errorName).toBe(
		"LinkTypeNotFound",
	);
});

test("unknown source object 404s with ObjectNotFound", async () => {
	const res = await get("airports/NOPE/links/tracked_assets");
	expect(res.status).toBe(404);
	expect(((await res.json()) as { errorName: string }).errorName).toBe(
		"ObjectNotFound",
	);
});

test("unknown object type 404s with ObjectTypeNotFound", async () => {
	const res = await get("no_such_type/LHR/links/tracked_assets");
	expect(res.status).toBe(404);
	expect(((await res.json()) as { errorName: string }).errorName).toBe(
		"ObjectTypeNotFound",
	);
});

test("invalid pageSize 400s", async () => {
	const res = await get("airports/LHR/links/tracked_assets?pageSize=0");
	expect(res.status).toBe(400);
});
