import { expect, test } from "bun:test";
import { modifyOntology } from "../lib/ontology-changes";
import { resources, schemas } from "../lib/store";
import service from "../services/map-rendering-service";

const call = (path: string) => {
	const url = new URL(`http://localhost/map-rendering-service/api${path}`);
	return service.handle({
		req: new Request(url, { method: "GET" }),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => undefined,
	});
};

const seedObjectType = async () => {
	const name = `svgesc${crypto.randomUUID().slice(0, 8)}`;
	const rid = `ri.foundry.main.dataset.${name}`;
	const stamp = new Date().toISOString();
	resources.push({
		rid,
		name,
		type: "dataset",
		parent: "ri.compass.main.folder.home",
		createdBy: "seed",
		createdAt: stamp,
		updatedAt: stamp,
	});
	schemas.push({
		datasetRid: rid,
		branchId: "master",
		fields: [{ name: "id", type: "STRING", nullable: false }],
	});
	await modifyOntology({
		objectTypes: {
			[name]: {
				type: "update",
				update: {
					objectType: {
						apiName: name,
						displayMetadata: {
							displayName: name,
							icon: {
								type: "blueprint",
								blueprint: {
									locator: "circle",
									color: '"/><script>alert(1)</script><circle fill="red',
								},
							},
						},
					},
				},
			},
		},
	});
	return name;
};

test("generic symbol svg never reflects an injected icon color", async () => {
	const name = await seedObjectType();
	const response = await call(`/symbols/generic/object-type.${name}`);
	expect(response?.status).toBe(200);
	const svg = (await response?.text()) ?? "";
	expect(svg).not.toContain("<script>");
	expect(svg).toContain("<circle");
	expect(svg.match(/<circle/g)).toHaveLength(1);
});
