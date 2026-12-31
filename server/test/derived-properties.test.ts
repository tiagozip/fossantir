import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import type { Service } from "../router";
import derived from "../services/derived-properties";

beforeAll(migrate);
const call = async (service: Service, method: string, path: string, input: unknown) => {
	const url = new URL(`http://localhost${service.prefix}${path.startsWith("/derivedProperties/") ? path.slice("/derivedProperties".length) : path}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => input });
	if (!response) throw new Error(`unhandled ${method} ${url.pathname}`);
	return response;
};
const base = { type: "base", base: { objectTypeRid: "ri.ontology.main.object-type.flights" } };
const delay = "ri.ontology.main.property.flights.delay_min";

test("derived properties loads objects, pages sets, and computes aggregation", async () => {
	const locator = { objectTypeRid: "ri.ontology.main.object-type.flights", objectPrimaryKey: { "ri.ontology.main.property.flights.flight_id": { type: "integer", integer: 1 } } };
	const calculated = {
		doubleDelay: {
			objectTypeRid: "ri.ontology.main.object-type.flights",
			definition: {
				type: "calculatedProperty",
				calculatedProperty: { calculation: { type: "operation", operation: { type: "multiply", multiply: { node1: { type: "property", property: delay }, node2: { type: "literal", literal: { type: "double", double: 2 } } } } } },
			},
		},
	};
	const loaded = await (await call(derived, "PUT", "/derivedProperties/objects/load", { objectLocators: [locator], derivedProperties: calculated })).json();
	expect(loaded.results[0].objectLocator).toEqual(locator);
	expect(loaded.results[0].derivedProperties.doubleDelay).toEqual({ type: "double", double: 24 });
	const linked = { city: { objectTypeRid: locator.objectTypeRid, definition: { type: "linkedObjectProperty", linkedObjectProperty: { linkDirection: "REVERSE", linkTypeRid: "ri.ontology.main.link-type.flight-origin-airport", targetPropertyRid: "ri.ontology.main.property.airports.city" } } } };
	const linkedResult = await (await call(derived, "PUT", "/derivedProperties/objects/load", { objectLocators: [locator], derivedProperties: linked })).json();
	expect(linkedResult.results[0].derivedProperties.city).toEqual({ type: "string", string: "New York" });
	const missing = await (await call(derived, "PUT", "/derivedProperties/objects/load", { objectLocators: [{ ...locator, objectPrimaryKey: { flight_id: { type: "integer", integer: 999 } } }] })).json();
	expect(missing.results).toEqual([null]);
	const page = await (await call(derived, "PUT", "/derivedProperties/objectSets/objects", { objectSet: base, pageSize: 1, pageToken: null })).json();
	expect(page.objectLocators).toHaveLength(1);
	expect(page.totalResults).toBeGreaterThan(1);
	expect(page.nextPageToken).toBe("1");
	const next = await (await call(derived, "PUT", "/derivedProperties/objectSets/objects", { objectSet: base, pageSize: 1, pageToken: page.nextPageToken })).json();
	expect(next.objectLocators[0]).not.toEqual(page.objectLocators[0]);
	const aggregation = await (await call(derived, "PUT", "/derivedProperties/objectSets/aggregate", {
		objectSet: base,
		aggregation: {
			metrics: { count: { type: "count", count: {} }, averageDelay: { type: "avg", avg: { propertyId: { type: "property", property: delay } } } },
			subAggregation: { dimension: { type: "propertyValue", propertyValue: { propertyId: { type: "property", property: delay }, bucketing: { type: "exactValue", exactValue: {} } } }, ordering: [{ type: "keyOrdering", keyOrdering: { direction: "ASCENDING" } }] },
		},
	})).json();
	expect(aggregation.result.metrics.count).toBe(3);
	expect(aggregation.result.metrics.averageDelay).toBe(19);
	expect(aggregation.result.subAggregation.buckets.map((bucket: any) => bucket.key)).toEqual([0, 12, 45]);
});
