import { expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import metadata from "../services/ontology-metadata";
import objects from "../services/object-set-service";
import writeback from "../services/objects-writeback";

registerExtraSeed();

const call = async (
	service: typeof writeback,
	path: string,
	body: unknown = {},
	method = "POST",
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

const exact = (value: string) => ({ type: "exact", exact: value });
const vulcanClass = (name: string) => ({ kind: "vulcan", name });
const propertyClause = (name: string) => ({
	type: "propertyTypeTypeClasses",
	propertyTypeTypeClasses: { kind: exact("vulcan"), name: exact(name) },
});
const typeClassesClause = (name: string) => ({
	type: "typeClasses",
	typeClasses: { kind: exact("vulcan"), name: exact(name) },
});

const objectTypeByClass = async (name: string) => {
	const result = await (
		await call(
			metadata,
			"/ontology-metadata/api/ontology/search/v0/searchObjectTypes",
			{ clause: propertyClause(name), pageSizeLimit: 1 },
		)
	).json();
	return result.objectTypes[0]?.objectType;
};

const actionTypesByClass = async (names: string[]) => {
	const result = await (
		await call(
			metadata,
			"/ontology-metadata/api/ontology/search/v0/searchActionTypes",
			{
				clause: { type: "and", and: names.map(typeClassesClause) },
				pageSizeLimit: 50,
			},
		)
	).json();
	return result.actionTypes.map(
		(a: { actionType: { metadata: { rid: string; parameters: object } } }) =>
			a.actionType,
	);
};

const parameterByClass = (
	action: {
		metadata: {
			parameters: Record<
				string,
				{ rid: string; displayMetadata: { typeClasses: { name: string }[] } }
			>;
		};
	},
	name: string,
) =>
	Object.values(action.metadata.parameters).find((p) =>
		p.displayMetadata.typeClasses.some((c) => c.name === name),
	);

test("searchObjectTypes finds the three vulcan writeback object types", async () => {
	expect((await objectTypeByClass("annotation_id"))?.id).toBe(
		"vulcan_annotations",
	);
	expect((await objectTypeByClass("measurement_id"))?.id).toBe(
		"vulcan_measurements",
	);
	expect((await objectTypeByClass("section_plane_id"))?.id).toBe(
		"vulcan_section_planes",
	);
});

test("searchActionTypes narrows to the create action by parameter type class", async () => {
	const annotation = await actionTypesByClass([
		"annotation_title",
		"annotation_content",
		"part_instance_id",
		"annotation_attachment_x",
		"annotation_sphere_size",
		"cad_object",
	]);
	expect(annotation.map((a: any) => a.metadata.rid)).toEqual([
		"ri.actions.main.action-type.create-vulcan_annotations",
	]);
	const measurement = await actionTypesByClass(["measurement_points"]);
	expect(
		measurement.map((a: any) => a.metadata.rid),
	).toContain("ri.actions.main.action-type.create-vulcan_measurements");
	const sectionPlane = await actionTypesByClass([
		"section_plane_position",
		"section_plane_quaternion",
	]);
	expect(
		sectionPlane.map((a: any) => a.metadata.rid),
	).toContain("ri.actions.main.action-type.create-vulcan_section_planes");
});

test("applying the annotation create action persists an object the client can read back", async () => {
	const [action] = await actionTypesByClass([
		"annotation_title",
		"cad_object",
	]);
	const param = (name: string) => parameterByClass(action, name)?.rid as string;
	const parameters = {
		[param("annotation_title")]: { type: "string", string: "Weld seam" },
		[param("annotation_content")]: {
			type: "string",
			string: "Check tolerance",
		},
		[param("part_instance_id")]: { type: "string", string: "part-7" },
		[param("annotation_attachment_x")]: { type: "double", double: 1.5 },
		[param("annotation_attachment_y")]: { type: "double", double: -2.25 },
		[param("annotation_attachment_z")]: { type: "double", double: 0.75 },
		[param("annotation_sphere_size")]: { type: "double", double: 0.3 },
		[param("annotation_intent")]: { type: "string", string: "warning" },
		[param("annotation_timestamp")]: {
			type: "timestamp",
			timestamp: "2026-11-21T10:00:00.000Z",
		},
		[param("cad_object")]: {
			type: "objectLocator",
			objectLocator: {
				objectTypeId: "cad_models",
				primaryKey: { model_id: { type: "string", string: "1" } },
			},
		},
	};
	const applied = await (
		await call(writeback, "/actions/api/actions", {
			actionTypeRid: action.metadata.rid,
			parameters,
		})
	).json();
	expect(applied.actionRid).toBeTruthy();

	const page = await (
		await call(
			objects,
			"/object-set-service/api/objectSets/objects/top/initial",
			{
				objectSet: {
					type: "base",
					base: { objectTypeId: "vulcan_annotations" },
				},
				pageSize: 10,
			},
			"PUT",
		)
	).json();
	expect(page.totalResults).toBeGreaterThan(0);
	const row = page.results.find(
		(o: any) =>
			o.properties["ri.ontology.main.property.vulcan_annotations.annotation_title"]
				?.string === "Weld seam",
	);
	expect(row).toBeTruthy();
	expect(
		row.properties[
			"ri.ontology.main.property.vulcan_annotations.annotation_content"
		].string,
	).toBe("Check tolerance");
	expect(
		row.properties[
			"ri.ontology.main.property.vulcan_annotations.part_instance_id"
		].string,
	).toBe("part-7");
});

test("applying the measurement create action persists the points payload", async () => {
	const [action] = await actionTypesByClass(["measurement_points"]);
	const param = parameterByClass(action, "measurement_points")?.rid as string;
	const applied = await (
		await call(writeback, "/actions/api/actions", {
			actionTypeRid: action.metadata.rid,
			parameters: {
				[param]: {
					type: "doubleList",
					doubleList: { doubles: [0, 0, 0, 1, 1, 1] },
				},
			},
		})
	).json();
	expect(applied.actionRid).toBeTruthy();
	const page = await (
		await call(
			objects,
			"/object-set-service/api/objectSets/objects/top/initial",
			{
				objectSet: {
					type: "base",
					base: { objectTypeId: "vulcan_measurements" },
				},
				pageSize: 10,
			},
			"PUT",
		)
	).json();
	const stored = page.results
		.map(
			(o: any) =>
				o.properties[
					"ri.ontology.main.property.vulcan_measurements.measurement_points"
				]?.string,
		)
		.filter(Boolean);
	expect(stored).toContain(JSON.stringify({ doubles: [0, 0, 0, 1, 1, 1] }));
});

test("applying the section plane create action persists position and quaternion", async () => {
	const [action] = await actionTypesByClass([
		"section_plane_position",
		"section_plane_quaternion",
	]);
	const position = parameterByClass(action, "section_plane_position")
		?.rid as string;
	const quaternion = parameterByClass(action, "section_plane_quaternion")
		?.rid as string;
	const applied = await (
		await call(writeback, "/actions/api/actions", {
			actionTypeRid: action.metadata.rid,
			parameters: {
				[position]: { type: "doubleList", doubleList: { doubles: [1, 2, 3] } },
				[quaternion]: {
					type: "doubleList",
					doubleList: { doubles: [0, 0, 0, 1] },
				},
			},
		})
	).json();
	expect(applied.actionRid).toBeTruthy();
	const page = await (
		await call(
			objects,
			"/object-set-service/api/objectSets/objects/top/initial",
			{
				objectSet: {
					type: "base",
					base: { objectTypeId: "vulcan_section_planes" },
				},
				pageSize: 10,
			},
			"PUT",
		)
	).json();
	const positions = page.results
		.map(
			(o: any) =>
				o.properties[
					"ri.ontology.main.property.vulcan_section_planes.section_plane_position"
				]?.string,
		)
		.filter(Boolean);
	expect(positions).toContain(JSON.stringify({ doubles: [1, 2, 3] }));
});
