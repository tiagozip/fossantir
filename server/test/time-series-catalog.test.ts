import { expect, test } from "bun:test";
import { migrate } from "../db";
import type { Service } from "../router";
import timeSeriesCatalog, {
	quiverSeries,
} from "../services/time-series-catalog";

await migrate();

const call = async (
	service: Service,
	path: string,
	method = "GET",
	payload?: unknown,
) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

const quiver = "/quiver/api/series/v1";
const legacy = "/time-series-catalog/api/series/v1";
const tag = crypto.randomUUID();

test("unknown series lookups return a conjure 404", async () => {
	const response = await call(quiverSeries, `${quiver}/missing-${tag}`);
	expect(response.status).toBe(404);
	const body = await response.json();
	expect(body.errorName).toBe("Default:NotFound");
	expect(body.parameters.seriesId).toBe(`missing-${tag}`);
});

test("derived upsert creates a series that find, batch-find and search return", async () => {
	const node = { type: "intervalTimeSeries", units: ["m"] };
	const created = await (
		await call(
			quiverSeries,
			`${quiver}/derived?analysis=ri.quiver.main.analysis.${tag}`,
			"POST",
			{
				node,
				name: `Pump pressure ${tag}`,
				units: ["bar"],
				customProperties: {
					"digital-set": '{"value":[{"value":1,"name":"on"}]}',
				},
			},
		)
	).json();
	expect(created.seriesIdentifier).toBeString();
	expect(created.units).toEqual(["bar"]);
	expect(created.node).toEqual(node);

	const found = await (
		await call(quiverSeries, `${quiver}/${created.seriesIdentifier}`)
	).json();
	expect(found.name).toBe(`Pump pressure ${tag}`);

	const batch = await (
		await call(quiverSeries, `${quiver}/batch-find`, "POST", {
			seriesIds: [created.seriesIdentifier, `nope-${tag}`],
		})
	).json();
	expect(Object.keys(batch.results)).toEqual([created.seriesIdentifier]);
	expect(
		JSON.parse(
			batch.results[created.seriesIdentifier].result.customProperties[
				"digital-set"
			],
		).value[0].name,
	).toBe("on");

	const searched = await (
		await call(quiverSeries, `${quiver}/search`, "POST", {
			searchText: `pressure ${tag}`,
		})
	).json();
	expect(
		searched.results.map(
			(s: { seriesIdentifier: string }) => s.seriesIdentifier,
		),
	).toEqual([created.seriesIdentifier]);
	expect(searched.nextPageToken).toBeNull();

	const none = await (
		await call(quiverSeries, `${quiver}/search`, "POST", {
			searchText: `absent-${tag}`,
		})
	).json();
	expect(none.results).toEqual([]);

	const viaLegacy = await (
		await call(timeSeriesCatalog, `${legacy}/${created.seriesIdentifier}`)
	).json();
	expect(viaLegacy.seriesIdentifier).toBe(created.seriesIdentifier);
});

test("upserting an existing identifier updates in place", async () => {
	const id = `series-${tag}`;
	const first = await (
		await call(quiverSeries, `${quiver}/derived`, "POST", {
			node: {},
			name: "one",
			seriesIdentifier: id,
			units: ["a"],
		})
	).json();
	const second = await (
		await call(quiverSeries, `${quiver}/derived`, "POST", {
			node: {},
			name: "two",
			seriesIdentifier: id,
			units: ["b"],
		})
	).json();
	expect(second.seriesIdentifier).toBe(id);
	expect(second.createdAt).toBe(first.createdAt);
	expect(second.name).toBe("two");
	const found = await (await call(quiverSeries, `${quiver}/${id}`)).json();
	expect(found.units).toEqual(["b"]);
});

test("analysis query scopes search and find", async () => {
	const analysis = `ri.quiver.main.analysis.scope-${tag}`;
	const created = await (
		await call(quiverSeries, `${quiver}/derived?analysis=${analysis}`, "POST", {
			node: {},
			name: `scoped ${tag}`,
		})
	).json();
	const other = await call(
		quiverSeries,
		`${quiver}/${created.seriesIdentifier}?analysis=ri.quiver.main.analysis.other`,
	);
	expect(other.status).toBe(404);
	const own = await call(
		quiverSeries,
		`${quiver}/${created.seriesIdentifier}?analysis=${analysis}`,
	);
	expect(own.status).toBe(200);
	const scoped = await (
		await call(
			quiverSeries,
			`${quiver}/search?analysis=${analysis}`,
			"POST",
			{},
		)
	).json();
	expect(scoped.results).toHaveLength(1);
});

test("search pages with pageSize and pageToken", async () => {
	const names = ["a", "b", "c"].map((n) => `page-${tag}-${n}`);
	for (const name of names)
		await call(quiverSeries, `${quiver}/derived`, "POST", { node: {}, name });
	const first = await (
		await call(quiverSeries, `${quiver}/search`, "POST", {
			searchText: `page-${tag}`,
			pageSize: 2,
		})
	).json();
	expect(first.results.map((s: { name: string }) => s.name)).toEqual(
		names.slice(0, 2),
	);
	expect(first.nextPageToken).toBe("2");
	const second = await (
		await call(quiverSeries, `${quiver}/search`, "POST", {
			searchText: `page-${tag}`,
			pageSize: 2,
			pageToken: first.nextPageToken,
		})
	).json();
	expect(second.results.map((s: { name: string }) => s.name)).toEqual(
		names.slice(2),
	);
	expect(second.nextPageToken).toBeNull();
});

test("invalid requests are rejected", async () => {
	expect(
		(await call(quiverSeries, `${quiver}/derived`, "POST", { node: {} }))
			.status,
	).toBe(400);
	expect(
		(await call(quiverSeries, `${quiver}/derived`, "POST", { name: "x" }))
			.status,
	).toBe(400);
	expect(
		(
			await call(quiverSeries, `${quiver}/batch-find`, "POST", {
				seriesIds: "a",
			})
		).status,
	).toBe(400);
	expect(
		(await call(quiverSeries, `${quiver}/search`, "POST", { pageToken: "-1" }))
			.status,
	).toBe(400);
});

test("the removed points route is not handled", async () => {
	const url = new URL(`http://localhost${legacy}/x/points`);
	const response = await timeSeriesCatalog.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => ({}),
	});
	expect(response).toBeUndefined();
});

test("searchFieldOptions returns an empty object", async () => {
	const response = await call(quiverSeries, `${quiver}/searchFieldOptions`, "POST", {});
	expect(response.status).toBe(200);
	const body = await response.json();
	expect(body).toEqual({});
});
