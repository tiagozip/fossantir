import { kvGet, kvWriter } from "../db";
import { execute } from "../query/executor";
import { col, type Expr, limit, scan } from "../query/plan";
import {
	byRid,
	type Field,
	linkTypeDefs,
	me,
	resources,
	scheduleFlush,
	schemaOf,
} from "../lib/store";
import { fileRecords, findRecords } from "../lib/dataset-records";
import { rawReadAllowed } from "../lib/access";
import { json, type Service } from "../router";
import { putBlob } from "./blobster";
import { editLog } from "./edits";
import { operationsForResource, resolvePrincipal } from "./gatekeeper";
import {
	appendRows,
	type Region,
	regionOf,
	rowsByKey,
	updateRow,
} from "./fusion";
import { entryEdit } from "./objects-writeback";
import { objectTypes, rowsOf } from "./phonograph2-objects";

const PREFIX = "/fforms-server/api";
const OBJECT_PREFIX = "ri.phonograph2-objects.main.object.";
const FORM_PREFIX = "ri.fforms.main.form.";
const ATTACHMENT_PREFIX = "ri.blobster.main.blob.";

type Json = Record<string, any>;
type Origin = Json;
type Version = {
	formVersion: number;
	versionName: string;
	origin: Origin;
	sheet?: Json;
	formFlags: Json;
	postSubmissionSettings?: Json;
	isPublished: boolean;
	created: { time: string; userId: string };
	editVersionId: string;
};
type StoredForm = {
	formId: string;
	name: string;
	description: string;
	parentFolderRid: string | null;
	versions: Version[];
};
type Draft = {
	formId: string;
	fieldUri: string;
	filename: string;
	contentType: string;
	size: number;
};
type State = { forms: Record<string, StoredForm>; deleted: string[] };

const persisted = (await kvGet<State>("fforms", "state")) ?? {
	forms: {},
	deleted: [],
};
persisted.forms ??= {};
persisted.deleted ??= [];
const save = kvWriter("fforms", "state", () => persisted);

const CREATED_ID = new RegExp(
	`^${FORM_PREFIX.replaceAll(".", "\\.")}[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`,
);

const registerResource = (form: StoredForm) => {
	if (!CREATED_ID.test(form.formId) || byRid(form.formId)) return;
	const parent = form.parentFolderRid ? byRid(form.parentFolderRid) : undefined;
	if (!parent || !["compass-folder", "compass-project"].includes(parent.type))
		return;
	const created = form.versions[0]?.created;
	const time = created?.time ?? new Date().toISOString();
	resources.push({
		rid: form.formId,
		name: form.name,
		type: "foundry-form",
		parent: parent.rid,
		createdBy: created?.userId ?? me.id,
		createdAt: time,
		updatedAt: time,
		description: form.description || undefined,
	});
	scheduleFlush();
};

const unregisterResource = (formId: string) => {
	const index = resources.findIndex(
		(resource) =>
			resource.rid === formId &&
			["fforms-form", "foundry-form"].includes(resource.type),
	);
	if (index < 0) return;
	resources.splice(index, 1);
	scheduleFlush();
};

for (const form of Object.values(persisted.forms)) registerResource(form);

const drafts = new Map<string, Draft>();

const nameOf = (form: StoredForm) => byRid(form.formId)?.name ?? form.name;

const defaultFlags = () => ({
	frontend: {},
	backend: {
		hubbleFlags: { openInCreateMode: false, openInEditMode: true },
	},
});

const objectOrigin = (id: string) => ({
	type: "objectType",
	objectType: { objectTypeId: id },
});

const stamp = () => ({ time: new Date().toISOString(), userId: me.id });

const ensureDerivedResource = (resource: (typeof resources)[number]) => {
	const formId = `${FORM_PREFIX}${resource.name}`;
	if (
		persisted.deleted.includes(formId) ||
		persisted.forms[formId] ||
		byRid(formId)
	)
		return;
	resources.push({
		rid: formId,
		name: resource.name,
		type: "foundry-form",
		parent: resource.parent,
		createdBy: resource.createdBy,
		createdAt: resource.createdAt,
		updatedAt: resource.updatedAt,
		description: resource.description,
	});
	scheduleFlush();
};

const derivedForms = (): StoredForm[] =>
	resources
		.filter((resource) => resource.type === "dataset")
		.flatMap((resource) => {
			const formId = `${FORM_PREFIX}${resource.name}`;
			if (persisted.deleted.includes(formId) || persisted.forms[formId])
				return [];
			ensureDerivedResource(resource);
			return [
				{
					formId,
					name: resource.name,
					description: resource.description ?? "",
					parentFolderRid: resource.parent,
					versions: [
						{
							formVersion: 1,
							versionName: "",
							origin: objectOrigin(resource.name),
							formFlags: defaultFlags(),
							isPublished: true,
							created: {
								time: resource.createdAt,
								userId: resource.createdBy,
							},
							editVersionId: `${resource.rid}.1`,
						},
					],
				},
			];
		});

const allForms = () => [...Object.values(persisted.forms), ...derivedForms()];

const getForm = (formId: string) =>
	allForms().find((form) => form.formId === formId) ??
	allForms().find((form) => form.name === formId);

const writable = (form: StoredForm) => {
	if (persisted.forms[form.formId]) return persisted.forms[form.formId];
	persisted.forms[form.formId] = structuredClone(form);
	return persisted.forms[form.formId];
};

const versionOf = (form: StoredForm, formVersion: number) =>
	form.versions.find((version) => version.formVersion === formVersion);

const latestOf = (form: StoredForm) =>
	[...form.versions].sort((a, b) => b.formVersion - a.formVersion)[0];

const publishedOf = (form: StoredForm) =>
	form.versions.find((version) => version.isPublished);

const fusionOriginOf = (origin: Origin | undefined) => {
	if (origin?.type !== "fusion") return undefined;
	const documentRid = origin.fusion?.documentRid;
	const regionId = origin.fusion?.regionId;
	if (typeof documentRid !== "string" || typeof regionId !== "string")
		return undefined;
	return { documentRid, regionId };
};

const datasetOf = (origin: Origin | undefined) => {
	if (origin?.type !== "objectType") return undefined;
	const id = String(origin.objectType?.objectTypeId ?? "");
	const name = id.startsWith("ri.ontology.main.object-type.")
		? id.slice("ri.ontology.main.object-type.".length)
		: id;
	return resources.find(
		(resource) =>
			resource.type === "dataset" &&
			(resource.name === name || resource.rid === name),
	);
};

const locatorOf = (form: StoredForm, version: Version) => ({
	formId: form.formId,
	formVersion: version.formVersion,
});

const metadataOf = (form: StoredForm, version: Version) => ({
	locator: locatorOf(form, version),
	resourceMetadata: { name: nameOf(form), description: form.description },
	metadata: {
		isPublished: version.isPublished,
		origin: version.origin,
		versionMetadata: {
			versionName: version.versionName,
			created: version.created,
			editVersionId: version.editVersionId,
		},
	},
	formFlags: version.formFlags,
});

const sheetOf = (form: StoredForm, version: Version) => {
	if (version.sheet) return version.sheet;
	const dataset = datasetOf(version.origin);
	const fields = dataset ? (schemaOf(dataset.rid)?.fields ?? []) : [];
	return {
		name: form.name,
		fields: fields.map((field) => ({
			uri: field.name,
			name: field.name,
			type: "Text",
			options: {},
			validators: [],
		})),
		sheets: [],
	};
};

const definitionOf = (form: StoredForm, version: Version) => ({
	locator: locatorOf(form, version),
	resourceMetadata: { name: nameOf(form), description: form.description },
	definition: {
		metadata: { isPublished: version.isPublished, origin: version.origin },
		formFlags: version.formFlags,
		sheetConfig: {
			sheetConfigVersion: "V1",
			sheet: sheetOf(form, version),
		},
		...(version.postSubmissionSettings
			? { postSubmissionSettings: version.postSubmissionSettings }
			: {}),
	},
	validation: { isSchemaValid: true, valueTypeValidators: {} },
});

const failure = (
	status: number,
	errorName: string,
	parameters: Json = {},
	errorCode = status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT",
) =>
	json(
		{
			errorCode,
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status },
	);

const formNotFound = (formId: string) =>
	failure(404, "FormDefinition:NotFoundOrNoPermission", { formId });

const noContent = () => new Response(null, { status: 204 });

const forbidden = (errorName: string, parameters: Json = {}) =>
	failure(403, errorName, parameters, "PERMISSION_DENIED");

type Access = { view: boolean; edit: boolean; manage: boolean };

const ROLES = ["compass:view", "compass:edit", "compass:manage"];

const accessTo = async (rid: string): Promise<Access> => {
	const granted = new Set(
		operationsForResource(rid, await resolvePrincipal(), ROLES),
	);
	return {
		view: granted.has("compass:view"),
		edit: granted.has("compass:edit"),
		manage: granted.has("compass:manage"),
	};
};

const accessRidOf = (form: StoredForm) => {
	if (byRid(form.formId)) return form.formId;
	const dataset = datasetOf(latestOf(form)?.origin)?.rid;
	if (dataset && !persisted.forms[form.formId]) return dataset;
	if (form.parentFolderRid && byRid(form.parentFolderRid))
		return form.parentFolderRid;
	return dataset ?? form.formId;
};

const formAccess = (form: StoredForm) => accessTo(accessRidOf(form));

const originAccess = async (origin: Origin | undefined): Promise<Access> => {
	if (origin?.type === "noOrigin") {
		const active = !(await resolvePrincipal()).disabled;
		return { view: active, edit: active, manage: active };
	}
	const fusion = fusionOriginOf(origin);
	if (fusion) {
		const access = await accessTo(fusion.documentRid);
		return regionOf(fusion.documentRid, fusion.regionId)
			? access
			: { ...access, edit: false };
	}
	const dataset = datasetOf(origin);
	if (!dataset) return { view: false, edit: false, manage: false };
	return accessTo(dataset.rid);
};

const createDenied = async (origin: Origin, parentFolderRid: unknown) => {
	const parent =
		typeof parentFolderRid === "string" ? byRid(parentFolderRid) : undefined;
	if (parent && !(await accessTo(parent.rid)).edit)
		return forbidden("FormDefinition:CreateFormForOriginNotAllowed", {
			parentFolderRid,
		});
	if (!(await originAccess(origin)).edit)
		return forbidden("FormDefinition:CreateFormForOriginNotAllowed");
	return undefined;
};

const viewable = async (form: StoredForm | undefined) =>
	form && (await formAccess(form)).view ? form : undefined;

const persist = () => {
	save();
};

const editsOf = (objectRid: string) =>
	editLog.filter((item) => item.entry.edit.objectRid === objectRid).length;

const fusionValues = (region: Region, values: Record<string, string>) =>
	Object.fromEntries(
		region.columns.map((column) => [
			column.id,
			{
				editable: true,
				value: { type: "stringValue", stringValue: values[column.id] ?? "" },
			},
		]),
	);

const fusionEntriesOf = async (form: StoredForm, requested: unknown[]) => {
	const fusion = fusionOriginOf(latestOf(form)?.origin);
	if (!fusion || !(await accessTo(fusion.documentRid)).view) return [];
	const region = regionOf(fusion.documentRid, fusion.regionId);
	if (!region) return [];
	const keyColumn = region.columns[0]?.id ?? "";
	return requested.flatMap((entry) => {
		if (entry?.type === "fusion") {
			const row = region.rows.find(
				(item) => item.rowId === String(entry.fusion?.rowId),
			);
			return row
				? [
						{
							type: "fusion",
							fusion: {
								entryId: { rowId: row.rowId },
								values: fusionValues(region, row.values),
							},
						},
					]
				: [];
		}
		const pkey = entry?.fusionPkey ?? entry?.fusionPKey;
		if (!pkey) return [];
		const row = rowsByKey(region, keyColumn, String(pkey.pkeyValue ?? ""))[0];
		return row
			? [
					{
						type: "fusionPkey",
						fusionPkey: {
							entryId: { pkeyValue: String(pkey.pkeyValue) },
							values: fusionValues(region, row.values),
						},
					},
				]
			: [];
	});
};

const entriesOf = async (formId: string, requested: unknown) => {
	const form = await viewable(getForm(formId));
	if (!form || !Array.isArray(requested)) return [];
	if (fusionOriginOf(latestOf(form)?.origin))
		return fusionEntriesOf(form, requested);
	const dataset = datasetOf(latestOf(form)?.origin);
	if (!dataset || !(await accessTo(dataset.rid)).view) return [];
	const typeId = dataset.name;
	const ids = new Set(
		requested.flatMap((entry) =>
			entry?.type === "phonograph" &&
			typeof entry.phonograph?.objectId === "string"
				? [entry.phonograph.objectId]
				: [],
		),
	);
	const headers = schemaOf(dataset.rid)?.fields.map((f) => f.name) ?? [];
	const prefix = `${OBJECT_PREFIX}${typeId}.`;
	const keys = [...ids].flatMap((id) => {
		if (!id.startsWith(prefix)) return [];
		try {
			return [decodeURIComponent(id.slice(prefix.length))];
		} catch {
			return [];
		}
	});
	const guarded = !rawReadAllowed(dataset.rid);
	const records = headers[0]
		? await findRecords(dataset.rid, headers[0], keys, undefined, guarded ? "master" : undefined).catch(() => [])
		: guarded
			? []
			: fileRecords(dataset.rid);
	return records.flatMap((record) => {
		const names = headers.length ? headers : Object.keys(record);
		const objectId = `${OBJECT_PREFIX}${typeId}.${encodeURIComponent(record[names[0]] ?? "")}`;
		if (!ids.has(objectId)) return [];
		return [
			{
				type: "phonograph",
				phonograph: {
					entryId: { objectId },
					baseVersion: "1",
					editsVersion: String(editsOf(objectId)),
					entityVersion: "1",
					values: Object.fromEntries(
						names.map((header) => [
							header,
							{
								editable: true,
								value: {
									type: "stringValue",
									stringValue: record[header] ?? "",
								},
							},
						]),
					),
				},
			},
		];
	});
};

const plain = (value: any): string | undefined => {
	if (!value || typeof value !== "object") return undefined;
	if (value.type === "stringValue") return String(value.stringValue ?? "");
	if (value.type === "dateValue")
		return String(value.dateValue?.isoString ?? "");
	if (value.type === "stringArray")
		return (value.stringArray ?? []).map(String).join(";");
	if (value.type === "dateArray")
		return (value.dateArray ?? [])
			.map((item: Json) => String(item?.isoString ?? ""))
			.join(";");
	if (value.type === "createAttachmentValue")
		return attachmentRidsOf(value).join(";");
	return undefined;
};

const attachmentRidsOf = (value: unknown): string[] => {
	const rids = (value as Json | undefined)?.createAttachmentValue
		?.attachmentRids;
	return (value as Json | undefined)?.type === "createAttachmentValue" &&
		Array.isArray(rids)
		? rids.map(String)
		: [];
};

const uploadedRidsOf = (form: StoredForm, value: unknown) => {
	const item = value as Json | undefined;
	const strings =
		item?.type === "stringValue"
			? [item.stringValue]
			: item?.type === "stringArray" && Array.isArray(item.stringArray)
				? item.stringArray
				: [];
	return [
		...attachmentRidsOf(value),
		...strings.filter(
			(rid: unknown) =>
				typeof rid === "string" &&
				drafts.get(rid)?.formId === form.formId,
		),
	];
};

const fieldsOf = (node: unknown): Json[] => {
	if (!node || typeof node !== "object") return [];
	if (Array.isArray(node)) return node.flatMap(fieldsOf);
	const item = node as Json;
	const own = typeof item.uri === "string" && item.type ? [item] : [];
	return [
		...own,
		...Object.entries(node)
			.filter(([key]) => key !== "options")
			.flatMap(([, child]) => fieldsOf(child)),
	];
};

const uploadFolderOf = (form: StoredForm, fieldUri: string, value: Json) => {
	const version = latestOf(form);
	const field = version
		? fieldsOf(sheetOf(form, version)).find((item) => item.uri === fieldUri)
		: undefined;
	const candidates = [
		value?.createAttachmentValue?.subfolderRid,
		field?.options?.uploadFolder,
		form.parentFolderRid,
	];
	return candidates
		.map((rid) => (typeof rid === "string" ? byRid(rid) : undefined))
		.find(
			(resource) =>
				resource &&
				["compass-folder", "compass-project"].includes(resource.type),
		);
};

const finalizeAttachments = (form: StoredForm, properties: Json) => {
	const failed: string[] = [];
	for (const [uri, value] of Object.entries(properties ?? {})) {
		for (const rid of uploadedRidsOf(form, value)) {
			if (byRid(rid)) continue;
			const draft = drafts.get(rid);
			const folder = uploadFolderOf(form, uri, value as Json);
			if (!draft || draft.formId !== form.formId || !folder) {
				failed.push(rid);
				continue;
			}
			const time = new Date().toISOString();
			resources.push({
				rid,
				name: draft.filename,
				type: "fforms-attachment",
				parent: folder.rid,
				createdBy: me.id,
				createdAt: time,
				updatedAt: time,
			});
			drafts.delete(rid);
		}
	}
	return failed;
};

const uploadDraft = async (req: Request, url: URL, formId: string) => {
	const form = await viewable(getForm(formId));
	if (!form) return formNotFound(formId);
	if (!(await originAccess(latestOf(form)?.origin)).edit)
		return forbidden("FormEntries:PhonographEntryParseError", {
			formId,
			message: "no edit access to the form's origin",
		});
	const fieldUri = url.searchParams.get("fieldUri") ?? "";
	const filename = url.searchParams.get("filename") ?? "";
	if (!fieldUri || !filename)
		return failure(400, "Default:InvalidArgument", {
			message: "fieldUri and filename are required",
		});
	const bytes = new Uint8Array(await req.arrayBuffer());
	const contentType =
		url.searchParams.get("contentType") || "application/octet-stream";
	const rid = `${ATTACHMENT_PREFIX}${crypto.randomUUID()}`;
	await putBlob(rid, bytes, contentType);
	drafts.set(rid, {
		formId: form.formId,
		fieldUri,
		filename,
		contentType,
		size: bytes.byteLength,
	});
	return json(rid);
};

const parseObjectRid = (rid: unknown) => {
	if (typeof rid !== "string" || !rid.startsWith(OBJECT_PREFIX))
		return undefined;
	const rest = rid.slice(OBJECT_PREFIX.length);
	const dot = rest.indexOf(".");
	if (dot < 0) return undefined;
	const type = objectTypes().find((item) => item.id === rest.slice(0, dot));
	if (!type) return undefined;
	const pk = decodeURIComponent(rest.slice(dot + 1));
	const row = rowsOf(type).find((item) => item[type.primaryKey] === pk);
	return row ? { type, pk, row, rid } : undefined;
};

type RemoteLink = {
	typeId: string;
	objectRid: string;
	key: string;
	sourceKey: string;
	current: string;
	added: boolean;
};
type LinkPlan = { own: Record<string, unknown>; remote: RemoteLink[] };

const linksOf = (
	typeId: string,
	links: unknown,
): LinkPlan | { problem: string } => {
	const plan: LinkPlan = { own: {}, remote: [] };
	for (const [linkId, change] of Object.entries(
		links && typeof links === "object" ? links : {},
	)) {
		const def = linkTypeDefs.find(
			(item) => item.id === linkId || item.rid === linkId,
		);
		if (!def) return { problem: `link type ${linkId} not found` };
		const items = Array.isArray((change as Json)?.linkChanges)
			? (change as Json).linkChanges
			: [];
		for (const item of items) {
			const linked = parseObjectRid(item?.linkedObjectRid);
			if (!linked)
				return {
					problem: `linked object ${item?.linkedObjectRid} not found`,
				};
			const added = item?.changeType?.type !== "linkDeleted";
			if (
				def.toObjectType === typeId &&
				linked.type.id === def.fromObjectType
			) {
				plan.own[def.toKey] = added ? (linked.row[def.fromKey] ?? "") : "";
				continue;
			}
			if (
				def.fromObjectType === typeId &&
				linked.type.id === def.toObjectType
			) {
				plan.remote.push({
					typeId: linked.type.id,
					objectRid: linked.rid,
					key: def.toKey,
					sourceKey: def.fromKey,
					current: String(linked.row[def.toKey] ?? ""),
					added,
				});
				continue;
			}
			return {
				problem: `link type ${linkId} does not connect ${typeId} and ${linked.type.id}`,
			};
		}
	}
	return plan;
};

const rowOf = (typeId: string, pk: string) => {
	const type = objectTypes().find((item) => item.id === typeId);
	return type
		? rowsOf(type).find((item) => item[type.primaryKey] === pk)
		: undefined;
};

const applyRemote = (remote: RemoteLink[], source: Record<string, string>) => {
	for (const link of remote) {
		const value = String(source[link.sourceKey] ?? "");
		if (!link.added && link.current !== value) continue;
		const done = entryEdit(link.typeId, "modify", {
			objectRid: link.objectRid,
			[link.key]: link.added ? value : "",
		});
		if (!done.ok) return link.objectRid;
	}
	return undefined;
};

const typeIdOf = (form: StoredForm) => {
	const dataset = datasetOf(latestOf(form)?.origin);
	return dataset?.name;
};

const entryFailure = (
	reason: string,
	problems: string[],
	objectRid?: string,
) => {
	const parameters = { message: problems.join("; "), objectRid };
	if (reason === "columns")
		return failure(400, "Phonograph2:ColumnsNotFound", parameters);
	if (reason === "exists")
		return failure(409, "Phonograph2:RowAlreadyExists", parameters, "CONFLICT");
	if (reason === "pk")
		return failure(
			400,
			"Phonograph2:InvalidColumnsForPrimaryKeyValue",
			parameters,
		);
	if (reason === "notFound")
		return failure(404, "FormEntries:PhonographEntryParseError", parameters);
	return failure(400, "FormEntries:PhonographEntryParseError", parameters);
};

const propertiesOf = (phonograph: Json) => {
	const out: Record<string, unknown> = {};
	for (const [uri, value] of Object.entries(phonograph?.properties ?? {})) {
		const converted = plain(value);
		if (converted === undefined) return undefined;
		out[uri] = converted;
	}
	return out;
};

const fusionFailure = (message: string, status = 400) =>
	failure(
		status,
		status === 404 ? "Default:NotFound" : "Default:InvalidArgument",
		{ message },
	);

const writeFusion = async (
	kind: "create" | "modify",
	fusion: { documentRid: string; regionId: string },
	entries: unknown[],
) => {
	const region = regionOf(fusion.documentRid, fusion.regionId);
	if (!region) return fusionFailure("the form's fusion region does not exist");
	const keyColumn = region.columns[0]?.id ?? "";
	const planned: { rowId?: string; values: Record<string, string> }[] = [];
	for (const raw of entries) {
		const entry = raw as Json | undefined;
		const body =
			entry?.type === "fusion"
				? entry.fusion
				: entry?.type === "fusionPKey" || entry?.type === "fusionPkey"
					? (entry.fusionPKey ?? entry.fusionPkey)
					: undefined;
		if (!body) return fusionFailure("only fusion entries are supported");
		const values = propertiesOf(body) as Record<string, string> | undefined;
		if (!values) return fusionFailure("unsupported property value");
		const unknown = Object.keys(values).filter(
			(id) => !region.columns.some((column) => column.id === id),
		);
		if (unknown.length)
			return fusionFailure(`unknown region columns ${unknown.join(", ")}`);
		if (kind === "create") {
			planned.push({ values });
			continue;
		}
		const rowId =
			entry?.type === "fusion"
				? region.rows.find((row) => row.rowId === String(body.rowId))?.rowId
				: rowsByKey(region, keyColumn, String(body.pkeyValue ?? ""))[0]?.rowId;
		if (!rowId) return fusionFailure("the row to update does not exist", 404);
		planned.push({ rowId, values });
	}
	if (kind === "create") {
		const added =
			(await appendRows(
				fusion.documentRid,
				fusion.regionId,
				planned.map((item) => item.values),
			)) ?? [];
		return added.map((row) => ({ type: "fusion", fusion: { rowId: row.rowId } }));
	}
	for (const item of planned)
		await updateRow(
			fusion.documentRid,
			fusion.regionId,
			item.rowId ?? "",
			item.values,
		);
	return planned.map((item) => ({ type: "fusion", fusion: { rowId: item.rowId } }));
};

const writeEntries = async (
	kind: "create" | "modify",
	request: Json | undefined,
) => {
	if (!request || typeof request !== "object")
		return failure(400, "FormEntries:PhonographEntryParseError", {
			message: "the request must be keyed by form id",
		});
	const result: Record<string, unknown[]> = {};
	const unfinalized: string[] = [];
	for (const [formId, entries] of Object.entries(request)) {
		const form = await viewable(getForm(formId));
		if (!form) return formNotFound(formId);
		if (!(await originAccess(latestOf(form)?.origin)).edit)
			return forbidden("FormEntries:PhonographEntryParseError", {
				formId,
				message: "no edit access to the form's origin",
			});
		const fusion = fusionOriginOf(latestOf(form)?.origin);
		if (fusion) {
			if (!Array.isArray(entries))
				return fusionFailure("entries must be an array");
			const written = await writeFusion(kind, fusion, entries);
			if (written instanceof Response) return written;
			result[formId] = written;
			continue;
		}
		const typeId = typeIdOf(form);
		if (!typeId || !Array.isArray(entries))
			return failure(400, "FormEntries:PhonographEntryParseError", {
				message: "the form has no object type origin",
			});
		const planned: {
			params: Json;
			objectRid: string;
			pk: string;
			remote: RemoteLink[];
			properties: Json;
		}[] = [];
		const seen = new Set<string>();
		for (const entry of entries) {
			const phonograph = entry?.phonograph;
			if (entry?.type !== "phonograph" || !phonograph)
				return failure(400, "FormEntries:PhonographEntryParseError", {
					message: "only phonograph entries are supported",
				});
			const properties = propertiesOf(phonograph);
			if (!properties)
				return failure(400, "FormEntries:PhonographEntryParseError", {
					message: "unsupported property value",
				});
			const pending = Object.values(phonograph.properties ?? {})
				.flatMap(attachmentRidsOf)
				.filter(
					(rid) => !byRid(rid) && drafts.get(rid)?.formId !== form.formId,
				);
			if (pending.length)
				return failure(400, "FormEntries:PhonographEntryParseError", {
					message: `attachments ${pending.join(", ")} were not uploaded to this form`,
				});
			const missingFolder = Object.entries(phonograph.properties ?? {}).find(
				([uri, value]) =>
					uploadedRidsOf(form, value).some((rid) => !byRid(rid)) &&
					!uploadFolderOf(form, uri, value as Json),
			);
			if (missingFolder)
				return failure(400, "FormEntries:PhonographEntryParseError", {
					message: `field ${missingFolder[0]} has no upload folder`,
				});
			const links = linksOf(typeId, phonograph.links);
			if ("problem" in links)
				return failure(400, "FormEntries:PhonographEntryParseError", {
					message: links.problem,
				});
			const params: Json =
				kind === "modify"
					? { ...properties, ...links.own, objectRid: phonograph.objectId }
					: { ...properties, ...links.own };
			if (kind === "modify") {
				const current = editsOf(String(phonograph.objectId));
				if (String(phonograph.editsVersion ?? current) !== String(current))
					return failure(
						409,
						"Phonograph2:EditsVersionMismatch",
						{
							objectRid: phonograph.objectId,
						},
						"CONFLICT",
					);
			}
			const checked = entryEdit(typeId, kind, params, true);
			if (!checked.ok) return entryFailure(checked.reason, checked.problems);
			if (seen.has(checked.objectRid))
				return entryFailure("exists", ["duplicate entry in request"]);
			seen.add(checked.objectRid);
			planned.push({
				params,
				objectRid: checked.objectRid,
				pk: checked.pk,
				remote: links.remote,
				properties: phonograph.properties ?? {},
			});
		}
		for (const item of planned) {
			const done = entryEdit(typeId, kind, item.params);
			if (!done.ok)
				return entryFailure(done.reason, done.problems, item.objectRid);
			unfinalized.push(...finalizeAttachments(form, item.properties));
			const failedLink = applyRemote(
				item.remote,
				rowOf(typeId, item.pk) ?? {},
			);
			if (failedLink) {
				scheduleFlush();
				return failure(400, "FormEntries:PhonographEntryFailedCreateLink", {
					objectRid: item.objectRid,
					linkedObjectRid: failedLink,
				});
			}
		}
		result[formId] = planned.map((item) => ({
			type: "phonograph",
			phonograph: { objectId: item.objectRid },
		}));
	}
	scheduleFlush();
	if (unfinalized.length)
		return failure(
			500,
			"FormEntries:EntriesCreatedOrUpdatedButFailedToFinalizeAttachments",
			{ fileRidsThatFailedToFinalize: unfinalized.join(",") },
			"INTERNAL",
		);
	return json(result);
};

const originOf = (value: any): Origin | undefined =>
	value && typeof value === "object" && typeof value.type === "string"
		? value
		: undefined;

const searchColumn = async (request: Json) => {
	const datasetId = String(request?.datasetRid ?? request?.targetRid ?? "");
	const dataset = resources.find(
		(resource) =>
			resource.type === "dataset" &&
			(resource.rid === datasetId || resource.name === datasetId),
	);
	if (!dataset)
		return failure(404, "FormsProxySearch:DatasetNotIndexed", {
			datasetRid: datasetId,
		});
	const fields = schemaOf(dataset.rid)?.fields ?? [];
	const column = String(request?.columnName ?? "");
	if (!fields.some((field) => field.name === column))
		return failure(400, "Default:InvalidArgument", {
			columnName: column,
		});
	const queryString = String(request?.queryString ?? "");
	const illegal = [
		...new Set(
			[...queryString].filter((char) => {
				const code = char.charCodeAt(0);
				return code < 32 || char === "\\";
			}),
		),
	];
	if (illegal.length)
		return failure(400, "FormsProxySearch:IllegalCharactersInQueryString", {
			illegalCharacters: illegal,
		});
	const numeric = (field: Field | undefined) =>
		!!field &&
		["INTEGER", "LONG", "SHORT", "BYTE", "FLOAT", "DOUBLE", "DECIMAL"].includes(
			field.type,
		);
	const conditions: Expr[] = [{ op: "notEmpty", arg: col(column) }];
	for (const item of Array.isArray(request?.filters) ? request.filters : []) {
		const field = fields.find((entry) => entry.name === item?.columnName);
		const values = (
			Array.isArray(item?.values) ? item.values : [].concat(item?.input ?? [])
		).map(String);
		if (!field || !values.length) continue;
		conditions.push({
			op: "in",
			arg: col(field.name),
			values: numeric(field) ? values.map(Number) : values,
		});
	}
	if (queryString)
		conditions.push({
			op: "contains",
			arg: col(column),
			value: queryString,
		});
	const cap = Math.min(
		Math.max(Number(request?.optionsCountLimit) || 30, 1),
		1000,
	);
	const result = await execute(
		limit(
			{
				kind: "sort",
				input: {
					kind: "aggregate",
					input: {
						kind: "filter",
						input: scan(dataset.rid),
						where: { op: "and", args: conditions },
					},
					groupBy: [{ name: "value", expr: col(column) }],
					metrics: [],
				},
				keys: [{ expr: col("value") }],
			},
			cap,
		),
	);
	return json({
		options: result.rows.map((row) => String(row[0])),
	});
};

const svc: Service = {
	name: "fforms",
	prefix: PREFIX,
	handle: async ({ req, url, path, method, body }) => {
		const rest = path.slice(PREFIX.length);

		if (method === "POST" && rest === "/metadata/v1/origin") {
			const origin = await body();
			const dataset = datasetOf(origin);
			const key = (value: Origin) =>
				value?.type === "objectType"
					? datasetOf(value)?.rid
					: JSON.stringify(value);
			const wanted = dataset?.rid ?? key(origin);
			const found = [];
			for (const form of allForms()) {
				const version = publishedOf(form) ?? latestOf(form);
				if (!version || key(version.origin) !== wanted) continue;
				if (await viewable(form)) found.push(metadataOf(form, version));
			}
			return json(found);
		}

		const metadata = rest.match(/^\/metadata\/v1\/([^/]+)$/);
		if (method === "GET" && metadata) {
			const form = await viewable(getForm(decodeURIComponent(metadata[1])));
			if (!form) return json([]);
			return json(
				[...form.versions]
					.sort((a, b) => b.formVersion - a.formVersion)
					.map((version) => metadataOf(form, version)),
			);
		}

		const latest = rest.match(/^\/definitions\/v1\/latest\/([^/]+)\/[^/]+$/);
		if (method === "GET" && latest) {
			const formId = decodeURIComponent(latest[1]);
			const form = await viewable(getForm(formId));
			const version = form && latestOf(form);
			return form && version
				? json(definitionOf(form, version))
				: formNotFound(formId);
		}

		const published = rest.match(
			/^\/definitions\/v1\/published\/([^/]+)\/[^/]+$/,
		);
		if (method === "GET" && published && published[1] !== "bulk") {
			const formId = decodeURIComponent(published[1]);
			const form = await viewable(getForm(formId));
			const version = form && publishedOf(form);
			return form && version
				? json(definitionOf(form, version))
				: formNotFound(formId);
		}

		if (
			method === "POST" &&
			/^\/definitions\/v1\/published\/bulk\/[^/]+$/.test(rest)
		) {
			const requested = await body();
			const found: Record<string, unknown> = {};
			for (const formId of Array.isArray(requested) ? requested : []) {
				const form = await viewable(getForm(formId));
				const version = form && publishedOf(form);
				if (form && version) found[formId] = definitionOf(form, version);
			}
			return json(found);
		}

		const versioned = rest.match(/^\/definitions\/v1\/([^/]+)\/(\d+)\/[^/]+$/);
		if (method === "GET" && versioned) {
			const formId = decodeURIComponent(versioned[1]);
			const form = await viewable(getForm(formId));
			const version = form && versionOf(form, Number(versioned[2]));
			return form && version
				? json(definitionOf(form, version))
				: formNotFound(formId);
		}

		const create = rest.match(/^\/definitions\/v1\/([^/]+)$/);
		if (method === "POST" && create) {
			const formId = decodeURIComponent(create[1]);
			const found = await viewable(getForm(formId));
			if (!found) return formNotFound(formId);
			if (!(await formAccess(found)).edit)
				return forbidden("FormDefinition:NotFoundOrNoPermission", { formId });
			const input = (await body()) ?? {};
			const origin = originOf(input.origin);
			if (!origin)
				return failure(400, "FormDefinition:CreateFormForOriginNotAllowed");
			if (!(await originAccess(origin)).edit)
				return forbidden("FormDefinition:CreateFormForOriginNotAllowed");
			const form = writable(found);
			const formVersion =
				Math.max(0, ...form.versions.map((version) => version.formVersion)) + 1;
			form.versions.push({
				formVersion,
				versionName: String(input.versionName ?? ""),
				origin,
				sheet: input.sheetConfig?.sheet,
				formFlags: input.formFlags ?? defaultFlags(),
				postSubmissionSettings: input.postSubmissionSettings,
				isPublished: false,
				created: stamp(),
				editVersionId: crypto.randomUUID(),
			});
			persist();
			return json({ formId: form.formId, formVersion });
		}

		const updateVersion = (
			pattern: RegExp,
			apply: (
				version: Version,
				input: Json,
			) => string | undefined | Promise<string | undefined>,
		) => {
			const match = rest.match(pattern);
			if (method !== "PUT" || !match) return undefined;
			return (async () => {
				const formId = decodeURIComponent(match[1]);
				const found = await viewable(getForm(formId));
				if (!found || !versionOf(found, Number(match[2])))
					return formNotFound(formId);
				if (!(await formAccess(found)).edit)
					return forbidden("FormDefinition:NotFoundOrNoPermission", {
						formId,
					});
				const form = writable(found);
				const version = versionOf(form, Number(match[2])) as Version;
				const problem = await apply(version, (await body()) ?? {});
				if (problem === "forbidden")
					return forbidden("FormDefinition:CreateFormForOriginNotAllowed");
				if (problem) return failure(400, problem);
				version.editVersionId = crypto.randomUUID();
				persist();
				return noContent();
			})();
		};

		const definitionUpdate = updateVersion(
			/^\/definitions\/v1\/([^/]+)\/(\d+)$/,
			(version, input) => {
				if (input.sheetConfig?.sheet) version.sheet = input.sheetConfig.sheet;
				if (typeof input.versionName === "string")
					version.versionName = input.versionName;
				if (input.formFlags) version.formFlags = input.formFlags;
				if ("postSubmissionSettings" in input)
					version.postSubmissionSettings = input.postSubmissionSettings;
				return undefined;
			},
		);
		if (definitionUpdate) return definitionUpdate;

		const originUpdate = updateVersion(
			/^\/definitions\/v1\/origin\/([^/]+)\/(\d+)$/,
			async (version, input) => {
				const origin = originOf(input.origin);
				if (!origin) return "FormDefinition:CreateFormForOriginNotAllowed";
				if (!(await originAccess(origin)).edit) return "forbidden";
				version.origin = origin;
				return undefined;
			},
		);
		if (originUpdate) return originUpdate;

		const nameUpdate = updateVersion(
			/^\/definitions\/v1\/versionName\/([^/]+)\/(\d+)$/,
			(version, input) => {
				version.versionName = String(input.versionName ?? "");
				return undefined;
			},
		);
		if (nameUpdate) return nameUpdate;

		if (method === "POST" && rest === "/forms/v1/create") {
			const input = (await body()) ?? {};
			const origin = originOf(input.origin);
			const name =
				(typeof input.name === "string" ? input.name.trim() : "") ||
				"Untitled form";
			if (!origin)
				return failure(400, "FormDefinition:CreateFormForOriginNotAllowed");
			if (origin.type === "objectType" && !datasetOf(origin))
				return failure(400, "FormDefinition:CreateFormForOriginNotAllowed", {
					objectTypeId: origin.objectType?.objectTypeId,
				});
			const denied = await createDenied(origin, input.parentFolderRid);
			if (denied) return denied;
			const formId = `${FORM_PREFIX}${crypto.randomUUID()}`;
			persisted.forms[formId] = {
				formId,
				name,
				description: "",
				parentFolderRid: input.parentFolderRid ?? null,
				versions: [
					{
						formVersion: 1,
						versionName: "",
						origin,
						formFlags: defaultFlags(),
						isPublished: false,
						created: stamp(),
						editVersionId: crypto.randomUUID(),
					},
				],
			};
			registerResource(persisted.forms[formId]);
			persist();
			return json({ formId });
		}

		if (method === "POST" && rest === "/forms/v1/create-autosaved") {
			const input = (await body()) ?? {};
			const origin = originOf(input.origin);
			if (!origin)
				return failure(400, "FormDefinition:CreateFormForOriginNotAllowed");
			const denied = await createDenied(origin, input.parentFolderRid);
			if (denied) return denied;
			const formId = `${FORM_PREFIX}${crypto.randomUUID()}`;
			persisted.forms[formId] = {
				formId,
				name: String(input.name ?? "Untitled form"),
				description: "",
				parentFolderRid: input.parentFolderRid ?? null,
				versions: [
					{
						formVersion: 1,
						versionName: "",
						origin,
						sheet: input.sheetConfig?.sheet,
						formFlags: input.formFlags ?? defaultFlags(),
						postSubmissionSettings: input.postSubmissionSettings,
						isPublished: false,
						created: stamp(),
						editVersionId: crypto.randomUUID(),
					},
				],
			};
			registerResource(persisted.forms[formId]);
			persist();
			return json({ formId });
		}

		if (method === "DELETE" && rest === "/forms/v1") {
			const input = await body();
			const ids: string[] = Array.isArray(input)
				? input
				: Array.isArray(input?.formIds)
					? input.formIds
					: [];
			const forms = [];
			for (const formId of ids) {
				const form = await viewable(getForm(formId));
				if (!form) continue;
				if (!(await formAccess(form)).manage)
					return forbidden("FormDefinition:NotFoundOrNoPermission", {
						formId,
					});
				forms.push(form);
			}
			for (const form of forms) {
				delete persisted.forms[form.formId];
				unregisterResource(form.formId);
				if (!persisted.deleted.includes(form.formId))
					persisted.deleted.push(form.formId);
			}
			persist();
			return noContent();
		}

		const publish = rest.match(/^\/forms\/v1\/publish\/([^/]+)(?:\/(\d+))?$/);
		if (publish && method === "POST" && publish[2]) {
			const formId = decodeURIComponent(publish[1]);
			const found = await viewable(getForm(formId));
			if (!found || !versionOf(found, Number(publish[2])))
				return formNotFound(formId);
			if (!(await formAccess(found)).edit)
				return forbidden("FormDefinition:NotFoundOrNoPermission", { formId });
			const form = writable(found);
			for (const version of form.versions)
				version.isPublished = version.formVersion === Number(publish[2]);
			persist();
			return noContent();
		}
		if (publish && method === "DELETE" && !publish[2]) {
			const formId = decodeURIComponent(publish[1]);
			const found = await viewable(getForm(formId));
			if (!found) return formNotFound(formId);
			if (!(await formAccess(found)).edit)
				return forbidden("FormDefinition:NotFoundOrNoPermission", { formId });
			const form = writable(found);
			for (const version of form.versions) version.isPublished = false;
			persist();
			return noContent();
		}

		if (method === "GET" && rest === "/permissions/v1") {
			const principal = await resolvePrincipal();
			if (principal.disabled) return json([]);
			const datasets = resources.filter(
				(resource) => resource.type === "dataset",
			);
			const canObject = objectTypes().some((type) =>
				datasets.some(
					(dataset) =>
						dataset.rid === type.datasetRid &&
						operationsForResource(dataset.rid, principal, [
							"compass:edit",
						]).includes("compass:edit"),
				),
			);
			const canFusion = resources.some(
				(resource) =>
					(resource.type as string) === "fusion-document" &&
					operationsForResource(resource.rid, principal, [
						"compass:edit",
					]).includes("compass:edit"),
			);
			return json([
				...(canObject ? ["OBJECT_TYPE"] : []),
				...(canFusion ? ["FUSION"] : []),
				"NO_ORIGIN",
			]);
		}

		const permission = rest.match(/^\/permissions\/v1\/form\/([^/]+)$/);
		if (method === "POST" && permission) {
			const origin = originOf(await body());
			const form = await viewable(getForm(decodeURIComponent(permission[1])));
			const access = form
				? await formAccess(form)
				: { view: false, edit: false, manage: false };
			return json({
				canManageForm: access.manage,
				canEditUnpublished: access.edit,
				canCreateNewUnpublishedVersion: access.edit,
				...(origin
					? { canManageFormOnOrigin: (await originAccess(origin)).edit }
					: {}),
			});
		}

		if (method === "POST" && rest === "/permissions/v1/manage-origin") {
			const origin = originOf(await body());
			return json(origin ? (await originAccess(origin)).edit : false);
		}

		if (method === "POST" && rest === "/proxySearch/v1/searchDatasetColumn")
			return searchColumn(await body());

		if (method === "POST" && rest === "/entries/v1/bulk/get") {
			const request = await body();
			const found: Record<string, unknown> = {};
			for (const [formId, ids] of Object.entries(request ?? {}))
				found[formId] = await entriesOf(formId, ids);
			return json(found);
		}

		if (method === "POST" && rest === "/entries/v1/bulk/create")
			return writeEntries("create", await body());

		if (method === "POST" && rest === "/entries/v1/bulk/update")
			return writeEntries("modify", await body());

		const upload = rest.match(/^\/entries\/v1\/([^/]+)\/attachment\/create$/);
		if (method === "POST" && upload)
			return uploadDraft(req, url, decodeURIComponent(upload[1]));

		const entries = rest.match(/^\/entries\/v1\/([^/]+)\/get$/);
		if (method === "POST" && entries)
			return json(
				await entriesOf(decodeURIComponent(entries[1]), await body()),
			);

		return undefined;
	},
};

export const formsPublishing: Service = {
	name: "forms-management-publishing",
	prefix: "/ai-fde/api/forms/v1/publish",
	handle: (ctx) => {
		if (ctx.method !== "POST") return undefined;
		return svc.handle({
			...ctx,
			path: `${PREFIX}${ctx.path.slice("/ai-fde/api".length)}`,
		});
	},
};

export default svc;
