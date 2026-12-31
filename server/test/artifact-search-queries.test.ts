import { expect, test } from "bun:test";
import type { CurrentUser } from "../lib/current-user";
import { call, prepareFixture } from "./sec-svc-16-helpers";

type Json = Record<string, any>;
const base = "/artifacts/api/artifact";
const all = { type: "all", all: {} };
const and = (...clauses: Json[]) => ({ type: "and", and: { clauses } });
const or = (...clauses: Json[]) => ({ type: "or", or: { clauses } });
const not = (query: Json) => ({ type: "not", not: { query } });
const exact = (field: string, ...value: unknown[]) => ({ type: "exact", exact: { field, value } });
const pg = (field: string, query: string) => ({ type: "pg", pg: { field, query } });

const search = async (user: CurrentUser, query: Json, extra: Json = {}) => {
	const response = await call(user, "PUT", `${base}/search`, { aggregations: [], limit: 50, loadLevel: [], namespaces: [], query, sort: [], ...extra });
	expect(response.status).toBe(200);
	return (await response.json()) as Json;
};
const store = async () => {
	const users = await prepareFixture("artifacts");
	const { alice, viewer, suffix } = users;
	const id = (service: string, type: string, name: string) => `ri.${service}.main.${type}.${name}-${suffix}`;
	const graph = id("otgraph", "graph", "supply");
	const plan = id("cosmos", "plan", "harbour");
	const old = id("cosmos", "plan", "old");
	const permissions = { [alice.id]: ["compass:view", "compass:edit"], [viewer.id]: ["compass:view"] };
	const response = await call(alice, "POST", `${base}/store_many`, {
		artifacts: [
			{ id: graph, type: "graph", name: `Supply Chain ${suffix}`, tags: [`red-${suffix}`, `blue-${suffix}`], permissions },
			{ id: plan, type: "plan", name: `Harbour ${suffix}`, description: "supply harbour notes", tags: [`blue-${suffix}`], permissions },
			{ id: old, type: "plan", name: `Old ${suffix}`, tags: [`blue-${suffix}`], archived: true, permissions },
		],
	});
	expect(response.status).toBe(204);
	return { ...users, graph, plan, old, mine: exact("TAGS", `blue-${suffix}`) };
};
const gids = (result: Json) => result.artifacts.map((item: Json) => item.artifactGid).sort();

test("quick search queries match by service, type, name and archive state", async () => {
	const { alice, bob, viewer, graph, plan, old, mine, suffix } = await store();
	const unarchived = { archivedFilter: { type: "unarchivedOnly", unarchivedOnly: {} } };
	const quick = and(
		or(pg("NAME", "sup*"), { type: "user", user: { field: "CREATED_BY", query: "sup" } }, pg("ALL", "sup")),
		mine,
		exact("PUBLISHED", true),
		{ type: "exists", exists: { field: "NAME" } },
		not(exact("NAME", "")),
	);
	expect(gids(await search(alice, quick, unarchived))).toEqual([graph]);
	expect(gids(await search(bob, quick, unarchived))).toEqual([]);
	expect(gids(await search(viewer, and(mine, exact("SERVICE", "cosmos"), exact("TYPE", "plan")), unarchived))).toEqual([plan]);
	expect(gids(await search(alice, mine))).toEqual([graph, plan, old].sort());
	expect(gids(await search(alice, and(mine, or({ type: "match", match: { field: "NAME", value: "harbour", boost: 2 } }, { type: "match", match: { field: "DESCRIPTION", value: "harbour" } }))))).toEqual([plan]);
	expect(gids(await search(alice, and(mine, { type: "user", user: { field: "CREATED_BY", query: `sf-alice-${suffix}`.toLowerCase() } })))).toHaveLength(3);
	expect(gids(await search(alice, and(mine, { type: "range", range: { field: "CREATED_TIME", gte: "2000-01-01T00:00:00Z", lte: "2001-01-01T00:00:00Z" } })))).toEqual([]);
	expect((await call(alice, "PUT", `${base}/search`, { query: { type: "generic", generic: {} }, limit: 1 })).status).toBe(400);
});

test("search pages with the client's token, sorts, and returns what the artifact table reads", async () => {
	const { alice, viewer, graph, mine, suffix } = await store();
	const sort = [{ field: "NAME", order: "DESCENDING" }];
	const first = await search(alice, mine, { limit: 2, sort });
	expect(first.artifacts.map((item: Json) => item.name)).toEqual([`Supply Chain ${suffix}`, `Old ${suffix}`]);
	const second = await search(alice, mine, { limit: 2, sort, pagingToken: first.pagingToken });
	expect(second.artifacts.map((item: Json) => item.name)).toEqual([`Harbour ${suffix}`]);
	expect(second.pagingToken).toBeNull();
	const [top] = first.artifacts;
	expect(top.artifactGid).toBe(graph);
	expect(top.created).toMatchObject({ userId: alice.id });
	expect(Number.isNaN(Date.parse(top.lastModified.timestamp))).toBe(false);
	expect(top.operations).toEqual(["gotham:artifact:edit"]);
	expect((await search(viewer, mine, { limit: 1, sort })).artifacts[0].operations).toEqual([]);
});

test("the label filter gets tag counts without loading artifacts", async () => {
	const { alice, bob, mine, suffix } = await store();
	const aggregations = [{ name: "tags", aggregation: { type: "terms", terms: { aggregations: [], buckets: 500, exclude: { type: "values", values: [`red-${suffix}`] }, field: "TAGS" } } }];
	const result = await search(alice, mine, { limit: 0, aggregations });
	expect(result.artifacts).toEqual([]);
	expect(result.aggregations).toEqual([{ name: "tags", aggregation: { type: "terms", terms: { buckets: [{ key: `blue-${suffix}`, count: 3 }] } } }]);
	const hidden = await search(bob, all, { limit: 0, aggregations });
	expect(JSON.stringify(hidden.aggregations)).not.toContain(`blue-${suffix}`);
});

test("a viewer of a published quiver artifact can load it in bulk", async () => {
	const { alice, viewer, bob, projectA, suffix } = await prepareFixture("quiver-artifact");
	const created = await call(alice, "POST", "/quiver/api/artifacts/v1", { name: `Shared ${suffix}`, parentFolderRid: projectA, metadata: { type: "templateMetadata", templateMetadata: {} } });
	const { id } = (await created.json()) as Json;
	const { byRid } = await import("../lib/store");
	const resource = byRid(id);
	if (resource) resource.parent = projectA;
	await call(alice, "POST", `/quiver/api/artifacts/v1/${id}/publish`, { value: { type: "canvasTemplateValue", canvasTemplateValue: { serializedMap: {} } } });
	const loaded = await call(viewer, "PUT", "/quiver/api/artifact/load_many", { ids: [id], loadLevel: ["NAME"] });
	expect(loaded.status).toBe(200);
	expect(((await loaded.json()) as Json).artifacts[id].name).toBe(`Shared ${suffix}`);
	const stranger = await call(bob, "PUT", "/quiver/api/artifact/load_many", { ids: [id], loadLevel: ["NAME"] });
	expect(JSON.stringify(await stranger.json())).not.toContain(`Shared ${suffix}`);
});
