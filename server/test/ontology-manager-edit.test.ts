import { expect, test } from "bun:test";
import type { Service } from "../router";
import gateway from "../services/graphql-gateway";
import ontology from "../services/ontology-metadata";

const call = async (service: Service, path: string, body: unknown) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const response = await service.handle({
		path: url.pathname,
		url,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => body,
	});
	expect(response?.status).toBe(200);
	return response;
};

const named = async (name: string, variables: unknown) => {
	const response = await call(gateway, "/bulk", {
		requests: [{ name, variables }],
	});
	const text = (await response?.text()) ?? "";
	return JSON.parse(text.trim().replace(/^data:/, "")).data;
};

const target = "flights";

const loadTarget = async () => {
	const response = await call(ontology, "/ontology/ontology/bulkLoadEntities", {
		objectTypes: [{ identifier: { objectTypeId: target } }],
	});
	const { objectTypes } = (await response?.json()) ?? { objectTypes: [] };
	return objectTypes[0].objectType;
};

const saveTarget = async (
	displayMetadata: Record<string, unknown>,
	propertyDisplayName: string,
) => {
	const current = await loadTarget();
	const propertyTypes = Object.fromEntries(
		Object.values(
			current.propertyTypes as Record<
				string,
				{ id: string; displayMetadata: Record<string, unknown> }
			>,
		).map((p) => [
			p.id,
			{
				...p,
				displayMetadata: {
					...p.displayMetadata,
					displayName:
						p.id === "origin"
							? propertyDisplayName
							: p.displayMetadata.displayName,
				},
			},
		]),
	);
	await call(ontology, "/ontology/v2/modify", {
		objectTypes: {
			[target]: {
				type: "update",
				update: {
					objectType: { ...current, displayMetadata, propertyTypes },
				},
			},
		},
	});
};

test("saving an object type edit persists it and the gateway picker shows it", async () => {
	const original = await loadTarget();
	const originalSku = original.propertyTypes[
		"ri.ontology.main.property.flights.origin"
	].displayMetadata.displayName as string;
	try {
		await saveTarget(
			{
				...original.displayMetadata,
				displayName: "Catalog item",
				pluralDisplayName: "Catalog items",
				description: "edited in the manager",
				icon: {
					type: "blueprint",
					blueprint: { locator: "cube", color: "#D33D17" },
				},
			},
			"Stock keeping unit",
		);
		const saved = await loadTarget();
		expect(saved.displayMetadata.displayName).toBe("Catalog item");
		expect(saved.displayMetadata.description).toBe("edited in the manager");
		expect(
			saved.propertyTypes["ri.ontology.main.property.flights.origin"]
				.displayMetadata.displayName,
		).toBe("Stock keeping unit");

		const page = await named("ObjectTypeSearchForPagedSelect", {
			pageSize: 20,
			filter: {},
		});
		const values = page.objectTypesV2.values as {
			apiName: string;
			displayName: string;
			iconV2: { locator: string; color: string };
		}[];
		const edited = values.find((value) => value.apiName === target);
		expect(edited?.displayName).toBe("Catalog item");
		expect(edited?.iconV2).toMatchObject({
			locator: "cube",
			color: "#D33D17",
		});
	} finally {
		await saveTarget(original.displayMetadata, originalSku);
	}
	const restored = await loadTarget();
	expect(restored.displayMetadata.displayName).toBe(
		original.displayMetadata.displayName,
	);
});

test("the object type picker returns distinct icons per object type", async () => {
	const page = await named("ObjectTypeSearchForPagedSelect", {
		pageSize: 20,
		filter: {},
	});
	const values = page.objectTypesV2.values as {
		apiName: string;
		iconV2: { locator: string; color: string };
	}[];
	expect(values.length).toBeGreaterThan(2);
	const locators = new Set(values.map((value) => value.iconV2.locator));
	expect(locators.size).toBeGreaterThan(1);
	expect(
		values.find((value) => value.apiName === "flights")?.iconV2,
	).toMatchObject({
		locator: "airplane",
	});
	for (const value of values) {
		expect(value.iconV2.locator).toBeTruthy();
		expect(value.iconV2.color).toMatch(/^#[0-9A-F]{6}$/i);
	}
});
