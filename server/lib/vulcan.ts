import { mediaItems } from "../services/mio";
import { txnsOf } from "./store";

type Row = Record<string, string>;

const classes: Record<string, string> = {
	"cad_models.model": "cad_media_reference",
	"cad_models.up_axis": "up_axis",
	"cad_models.model_unit": "model_unit",
	"vulcan_annotations.annotation_id": "annotation_id",
	"vulcan_annotations.annotation_title": "annotation_title",
	"vulcan_annotations.annotation_content": "annotation_content",
	"vulcan_annotations.part_instance_id": "part_instance_id",
	"vulcan_annotations.annotation_attachment_x": "annotation_attachment_x",
	"vulcan_annotations.annotation_attachment_y": "annotation_attachment_y",
	"vulcan_annotations.annotation_attachment_z": "annotation_attachment_z",
	"vulcan_annotations.annotation_sphere_size": "annotation_sphere_size",
	"vulcan_annotations.annotation_intent": "annotation_intent",
	"vulcan_annotations.annotation_timestamp": "annotation_timestamp",
	"vulcan_annotations.annotation_created_by": "annotation_created_by",
	"vulcan_annotations.cad_object": "cad_object",
	"vulcan_measurements.measurement_id": "measurement_id",
	"vulcan_measurements.measurement_points": "measurement_points",
	"vulcan_measurements.measurement_created_by": "measurement_created_by",
	"vulcan_measurements.measurement_timestamp": "measurement_timestamp",
	"vulcan_section_planes.section_plane_id": "section_plane_id",
	"vulcan_section_planes.section_plane_position": "section_plane_position",
	"vulcan_section_planes.section_plane_quaternion": "section_plane_quaternion",
	"vulcan_section_planes.section_plane_created_by": "section_plane_created_by",
	"vulcan_section_planes.section_plane_timestamp": "section_plane_timestamp",
};

export const vulcanWritebackTypes = [
	"vulcan_annotations",
	"vulcan_measurements",
	"vulcan_section_planes",
];

const autoIdColumns: Record<string, string> = {
	vulcan_annotations: "annotation_id",
	vulcan_measurements: "measurement_id",
	vulcan_section_planes: "section_plane_id",
};

export const vulcanAutoIdColumn = (object: string) => autoIdColumns[object];

const mimeTypes: Record<string, string> = {
	obj: "model/obj",
	stl: "model/stl",
	glb: "model/gltf-binary",
	gltf: "model/gltf+json",
	ply: "model/ply",
	"3mf": "model/3mf",
	dxf: "image/vnd.dxf",
	las: "application/vnd.las",
	laz: "application/vnd.las",
	step: "model/step",
	json: "application/json",
};

const mediaItemReferenceFor = (cell: string) => {
	const rest = cell.slice("mediaset:".length);
	const split = rest.indexOf("/");
	if (split < 0) return undefined;
	const mediaSetRid = rest.slice(0, split);
	const mediaItemRid = rest.slice(split + 1);
	if (!mediaSetRid || !mediaItemRid) return undefined;
	const item = mediaItems.get(mediaSetRid)?.get(mediaItemRid);
	if (!item) return undefined;
	const extension = item.path.split(".").pop()?.toLowerCase() ?? "";
	return {
		mimeType: item.mimeType ?? mimeTypes[extension] ?? "application/octet-stream",
		reference: {
			type: "mediaItem",
			mediaItem: { mediaSetRid, mediaItemRid },
		},
	};
};

export const vulcanTypeClass = (object: string, field: string) => {
	const name = classes[`${object}.${field}`];
	return name ? [{ kind: "vulcan", name }] : [];
};

export const isMediaReferenceProperty = (object: string, field: string) =>
	classes[`${object}.${field}`] === "cad_media_reference";

export const mediaReferenceFor = (cell: string | undefined) => {
	if (!cell) return undefined;
	if (cell.startsWith("mediaset:")) return mediaItemReferenceFor(cell);
	const split = cell.indexOf("/");
	if (split < 0) return undefined;
	const datasetRid = cell.slice(0, split);
	const logicalFilePath = cell.slice(split + 1);
	const end = txnsOf(datasetRid)
		.filter((t) => t.branchId === "master" && t.status === "COMMITTED")
		.at(-1);
	if (!end || !logicalFilePath) return undefined;
	const extension = logicalFilePath.split(".").pop()?.toLowerCase() ?? "";
	return {
		mimeType: mimeTypes[extension] ?? "application/octet-stream",
		reference: {
			type: "datasetFile",
			datasetFile: {
				fileReference: {
					datasetRid,
					endTransactionRid: end.rid,
					logicalFilePath,
				},
			},
		},
	};
};

export const vulcanValues = (objectType: string, row: Row) => {
	const values: Record<string, unknown> = {};
	for (const key of Object.keys(classes)) {
		const [object, field] = key.split(".");
		if (object !== objectType || !isMediaReferenceProperty(object, field))
			continue;
		const reference = mediaReferenceFor(row[field]);
		if (reference) values[field] = { type: "mediaReference", mediaReference: reference };
		else values[field] = { type: "null", null: {} };
	}
	return values;
};
