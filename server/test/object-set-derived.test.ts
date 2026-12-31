import { expect, test } from "bun:test";
import objects from "../services/object-set-service";

const call = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await objects.handle({
		req: new Request(url, { method: "PUT" }),
		url,
		path,
		method: "PUT",
		body: async () => body,
	});
	return (response as Response).json();
};

const linkDefinition = (linkTypeId: string) => ({
	type: "nativeLink",
	nativeLink: { relationIdentifier: { type: "relationId", relationId: linkTypeId } },
});

test("computes linkedProperty derived properties from withProperties", async () => {
	const page = await call(
		"/object-set-service/api/objectSets/objects/top/initial",
		{
			objectSet: {
				type: "withProperties",
				withProperties: {
					objectSet: { type: "base", base: { objectTypeId: "flights" } },
					derivedProperties: [
						{
							objectTypeOrInterfaceIdentifier:
								"ri.ontology.main.object-type.flights",
							derivedProperties: [
								{
									propertyIdentifier: {
										type: "propertyId",
										propertyId:
											"flight-origin-airport.TARGET.linkedProperty.city",
									},
									definition: {
										type: "linkedProperty",
										linkedProperty: {
											linkedPropertyIdentifier: {
												type: "propertyId",
												propertyId: "city",
											},
											linkDefinition: linkDefinition(
												"flight-origin-airport",
											),
										},
									},
								},
							],
						},
					],
				},
			},
			propertySet: {},
			pageSize: 10000,
		},
	);
	const flight = (page as any).results.find(
		(o: any) =>
			o.properties?.[
				"ri.ontology.main.property.flights.flight-origin-airport.TARGET.linkedProperty.city"
			],
	);
	expect(flight).toBeDefined();
	const value =
		flight.properties[
			"ri.ontology.main.property.flights.flight-origin-airport.TARGET.linkedProperty.city"
		];
	expect(value).toEqual({ type: "string", string: "New York" });
});

test("computes aggregatedProperty collectList derived properties", async () => {
	const page = await call(
		"/object-set-service/api/objectSets/objects/top/initial",
		{
			objectSet: {
				type: "withProperties",
				withProperties: {
					objectSet: { type: "base", base: { objectTypeId: "airports" } },
					derivedProperties: [
						{
							objectTypeOrInterfaceIdentifier:
								"ri.ontology.main.object-type.airports",
							derivedProperties: [
								{
									propertyIdentifier: {
										type: "propertyId",
										propertyId:
											"flight-origin-airport.SOURCE.collectList.delay_min",
									},
									definition: {
										type: "aggregatedProperty",
										aggregatedProperty: {
											aggregation: {
												type: "collectList",
												collectList: {
													property: "delay_min",
													limit: 100,
												},
											},
											linkDefinition: linkDefinition(
												"flight-origin-airport",
											),
										},
									},
								},
							],
						},
					],
				},
			},
			propertySet: {},
			pageSize: 10000,
		},
	);
	const airport = (page as any).results.find(
		(o: any) =>
			o.primaryKey?.["ri.ontology.main.property.airports.code"]?.string === "JFK" &&
			o.properties?.[
				"ri.ontology.main.property.airports.flight-origin-airport.SOURCE.collectList.delay_min"
			],
	);
	expect(airport).toBeDefined();
	const value =
		airport.properties[
			"ri.ontology.main.property.airports.flight-origin-airport.SOURCE.collectList.delay_min"
		];
	expect(value).toEqual({
		type: "array",
		array: { values: [{ type: "integer", integer: 12 }] },
	});
});

test("computes aggregatedProperty count derived properties", async () => {
	const page = await call(
		"/object-set-service/api/objectSets/objects/top/initial",
		{
			objectSet: {
				type: "withProperties",
				withProperties: {
					objectSet: { type: "base", base: { objectTypeId: "airports" } },
					derivedProperties: [
						{
							objectTypeOrInterfaceIdentifier:
								"ri.ontology.main.object-type.airports",
							derivedProperties: [
								{
									propertyIdentifier: {
										type: "propertyId",
										propertyId: "flight-origin-airport.SOURCE.count",
									},
									definition: {
										type: "aggregatedProperty",
										aggregatedProperty: {
											aggregation: { type: "count", count: {} },
											linkDefinition: linkDefinition(
												"flight-origin-airport",
											),
										},
									},
								},
							],
						},
					],
				},
			},
			propertySet: {},
			pageSize: 10000,
		},
	);
	const jfk = (page as any).results.find(
		(o: any) =>
			o.properties?.["ri.ontology.main.property.airports.flight-origin-airport.SOURCE.count"] &&
			o.primaryKey?.["ri.ontology.main.property.airports.code"]?.string === "JFK",
	);
	expect(jfk).toBeDefined();
	expect(
		jfk.properties["ri.ontology.main.property.airports.flight-origin-airport.SOURCE.count"],
	).toEqual({ type: "long", long: "1" });
});
