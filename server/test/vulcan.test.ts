import { expect, test } from "bun:test";
import { registerExtraSeed, registerVulcanMedia } from "../lib/seed-extra";
import dataProxy from "../services/foundry-data-proxy";
import mio from "../services/mio";
import objects from "../services/object-set-service";
import metadata from "../services/ontology-metadata";

registerExtraSeed();
await registerVulcanMedia();

const call = async (
	service: typeof objects,
	path: string,
	body: unknown = {},
	method = "PUT",
) => {
	const url = new URL(`http://localhost${path}`);
	const response = (await service.handle({
		req: new Request(url, { method }),
		url,
		path,
		method,
		body: async () => body,
	})) as Response;
	return response;
};

const vulcan = (name: string) => ({
	type: "propertyTypeTypeClasses",
	propertyTypeTypeClasses: {
		kind: { type: "exact", exact: "vulcan" },
		name: { type: "exact", exact: name },
	},
});

test("searchObjectTypes finds cad_models through the vulcan media reference type class", async () => {
	const response = await call(
		metadata,
		"/ontology-metadata/api/ontology/search/v0/searchObjectTypes",
		{ clause: vulcan("cad_media_reference"), pageSizeLimit: 500 },
		"POST",
	);
	const result = await response.json();
	expect(result.objectTypes.map((t: { objectType: { id: string } }) => t.objectType.id)).toEqual([
		"cad_models",
	]);
	const none = await (
		await call(
			metadata,
			"/ontology-metadata/api/ontology/search/v0/searchObjectTypes",
			{ clause: vulcan("cad_json"), pageSizeLimit: 500 },
			"POST",
		)
	).json();
	expect(none.objectTypes).toEqual([]);
});

test("cad_models properties carry vulcan type classes and a media reference type", async () => {
	const result = await (
		await call(
			metadata,
			"/ontology-metadata/api/ontology/search/v0/searchObjectTypes",
			{ clause: vulcan("cad_media_reference"), pageSizeLimit: 500 },
			"POST",
		)
	).json();
	const properties = result.objectTypes[0].objectType.propertyTypes ?? {};
	const byName = (name: string) =>
		Object.values<any>(properties).find((p) => p.apiName === name);
	expect(byName("model").typeClasses).toEqual([
		{ kind: "vulcan", name: "cad_media_reference" },
	]);
	expect(byName("model").type.type).toBe("mediaReference");
	expect(byName("up_axis").typeClasses).toEqual([
		{ kind: "vulcan", name: "up_axis" },
	]);
	expect(byName("model_unit").typeClasses).toEqual([
		{ kind: "vulcan", name: "model_unit" },
	]);
	expect(byName("name").typeClasses).toEqual([]);
});

test("loading cad_models objects yields a dataset file media reference that the data proxy serves", async () => {
	const page = await (
		await call(
			objects,
			"/object-set-service/api/objectSets/objects/top/initial",
			{
				objectSet: { type: "base", base: { objectTypeId: "cad_models" } },
				pageSize: 10,
			},
		)
	).json();
	expect(page.totalResults).toBe(7);
	const cube = page.results.find(
		(o: any) =>
			o.properties["ri.ontology.main.property.cad_models.name"].string ===
			"Cube",
	);
	const media =
		cube.properties["ri.ontology.main.property.cad_models.model"];
	expect(media.type).toBe("mediaReference");
	const { mimeType, reference } = media.mediaReference;
	expect(mimeType).toBe("model/obj");
	expect(reference.type).toBe("datasetFile");
	const file = reference.datasetFile.fileReference;
	expect(file.logicalFilePath).toBe("cube.obj");
	const served = await call(
		dataProxy,
		`/foundry-data-proxy/api/dataproxy/datasets/${file.datasetRid}/views/${file.endTransactionRid}/${file.logicalFilePath}`,
		{},
		"GET",
	);
	expect(served.status).toBe(200);
	expect(await served.text()).toContain("o cube");
});

test("text model formats resolve to dataset files the data proxy serves", async () => {
	const page = await (
		await call(
			objects,
			"/object-set-service/api/objectSets/objects/top/initial",
			{
				objectSet: { type: "base", base: { objectTypeId: "cad_models" } },
				pageSize: 10,
			},
		)
	).json();
	const sketch = page.results.find(
		(o: any) =>
			o.properties["ri.ontology.main.property.cad_models.name"].string ===
			"Sketch",
	);
	const media = sketch.properties["ri.ontology.main.property.cad_models.model"];
	expect(media.mediaReference.mimeType).toBe("image/vnd.dxf");
	const file = media.mediaReference.reference.datasetFile.fileReference;
	expect(file.logicalFilePath).toBe("sketch.dxf");
	const served = await call(
		dataProxy,
		`/foundry-data-proxy/api/dataproxy/datasets/${file.datasetRid}/views/${file.endTransactionRid}/${file.logicalFilePath}`,
		{},
		"GET",
	);
	expect(served.status).toBe(200);
	expect(await served.text()).toContain("ENTITIES");
});

test("step-json models resolve to a dataset file with a valid STEP-IR document", async () => {
	const page = await (
		await call(
			objects,
			"/object-set-service/api/objectSets/objects/top/initial",
			{
				objectSet: { type: "base", base: { objectTypeId: "cad_models" } },
				pageSize: 10,
			},
		)
	).json();
	const block = page.results.find(
		(o: any) =>
			o.properties["ri.ontology.main.property.cad_models.name"].string ===
			"Block",
	);
	const media = block.properties["ri.ontology.main.property.cad_models.model"];
	expect(media.mediaReference.mimeType).toBe("application/json");
	const file = media.mediaReference.reference.datasetFile.fileReference;
	expect(file.logicalFilePath).toBe("block.json");
	const served = await call(
		dataProxy,
		`/foundry-data-proxy/api/dataproxy/datasets/${file.datasetRid}/views/${file.endTransactionRid}/${file.logicalFilePath}`,
		{},
		"GET",
	);
	expect(served.status).toBe(200);
	const step = await served.json();
	expect(step.unit).toBe("meter");
	expect(step.nodes).toHaveLength(3);
	const shape = step.shapes[step.nodes[1].shapeId];
	expect(shape.faces).toHaveLength(6);
	for (const face of shape.faces) {
		expect(face.vertices).toHaveLength(12);
		for (const edge of face.edges) expect(step.edges[edge].points).toHaveLength(2);
	}
});

test("binary model formats resolve to media items the media set serves intact", async () => {
	const page = await (
		await call(
			objects,
			"/object-set-service/api/objectSets/objects/top/initial",
			{
				objectSet: { type: "base", base: { objectTypeId: "cad_models" } },
				pageSize: 10,
			},
		)
	).json();
	const cases = [
		{ name: "Widget", ext: "glb", mimeType: "model/gltf-binary", magic: "glTF" },
		{ name: "Bracket", ext: "3mf", mimeType: "model/3mf", magic: "PK" },
		{ name: "Scan", ext: "las", mimeType: "application/vnd.las", magic: "LASF" },
	];
	for (const c of cases) {
		const object = page.results.find(
			(o: any) =>
				o.properties["ri.ontology.main.property.cad_models.name"].string ===
				c.name,
		);
		const media =
			object.properties["ri.ontology.main.property.cad_models.model"];
		expect(media.type).toBe("mediaReference");
		expect(media.mediaReference.mimeType).toBe(c.mimeType);
		const ref = media.mediaReference.reference;
		expect(ref.type).toBe("mediaItem");
		const { mediaSetRid, mediaItemRid } = ref.mediaItem;
		const info = await (
			await call(
				mio,
				`/mio/api/media-set/${encodeURIComponent(mediaSetRid)}/items/${encodeURIComponent(mediaItemRid)}/info`,
				{},
				"GET",
			)
		).json();
		expect(info.path.endsWith(`.${c.ext}`)).toBe(true);
		const served = await call(
			mio,
			`/mio/api/media-set/${encodeURIComponent(mediaSetRid)}/items/${encodeURIComponent(mediaItemRid)}`,
			{},
			"GET",
		);
		expect(served.status).toBe(200);
		const bytes = new Uint8Array(await served.arrayBuffer());
		const head = new TextDecoder("latin1").decode(
			bytes.slice(0, c.magic.length),
		);
		expect(head).toBe(c.magic);
	}
});
