import { expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { userContext } from "../lib/current-user";
import { filesOf, resources } from "../lib/store";
import { registerExtraSeed } from "../lib/seed-extra";
import blobster from "../services/blobster";
import compass from "../services/compass";
import fforms from "../services/fforms";

registerExtraSeed();

const api = async (method: string, suffix: string, value?: unknown) => {
	const path = `/fforms-server/api${suffix}`;
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		body:
			value === undefined || method === "GET"
				? undefined
				: JSON.stringify(value),
	});
	const response = await fforms.handle({
		req,
		url,
		path,
		method,
		body: async () => value ?? {},
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : undefined };
};

const customers = {
	type: "objectType",
	objectType: { objectTypeId: "customers" },
};
const str = (stringValue: string) => ({ type: "stringValue", stringValue });
const customersRid = () =>
	resources.find((r) => r.type === "dataset" && r.name === "customers")?.rid ??
	"";
const csv = () =>
	filesOf(customersRid()).find((f) => f.path.endsWith(".csv"))?.content ?? "";

test("createForm persists a form that metadata and definitions serve", async () => {
	const created = await api("POST", "/forms/v1/create", {
		origin: customers,
		parentFolderRid: "ri.compass.main.folder.proj-demo",
		name: "Customer intake",
	});
	expect(created.status).toBe(200);
	const formId = created.body.formId as string;
	expect(formId).toStartWith("ri.fforms.main.form.");

	const definition = await api("GET", `/definitions/v1/latest/${formId}/V1`);
	expect(definition.status).toBe(200);
	expect(definition.body.locator).toEqual({ formId, formVersion: 1 });
	expect(definition.body.resourceMetadata.name).toBe("Customer intake");
	expect(definition.body.definition.metadata.isPublished).toBe(false);
	expect(definition.body.definition.sheetConfig.sheetConfigVersion).toBe("V1");

	const meta = await api("GET", `/metadata/v1/${formId}`);
	expect(meta.body).toHaveLength(1);
	expect(meta.body[0].metadata.versionMetadata.versionName).toBe("");
	expect(meta.body[0].metadata.versionMetadata.created.time).toBeString();

	const byOrigin = await api("POST", "/metadata/v1/origin", customers);
	const ids = byOrigin.body.map((m: any) => m.locator.formId);
	expect(ids).toContain(formId);
	expect(ids).toContain("ri.fforms.main.form.customers");
});

test("derived forms register foundry-form compass resources", async () => {
	const derived = "ri.fforms.main.form.customers";
	await api("POST", "/metadata/v1/origin", customers);
	const resource = resources.find((entry) => entry.rid === derived);
	expect(resource).toMatchObject({
		rid: derived,
		name: "customers",
		type: "foundry-form",
		parent: "ri.compass.main.folder.samples",
	});
});

const folderChildren = async (folderRid: string) => {
	const url = new URL(
		`http://localhost/compass/api/folders/${folderRid}/children`,
	);
	const response = await compass.handle({
		url,
		path: url.pathname,
		method: "GET",
		req: new Request(url),
		body: async () => undefined,
	});
	return ((await response?.json())?.values ?? []) as {
		rid: string;
		name: string;
		type: string;
	}[];
};

test("created forms show up in their compass folder until deleted", async () => {
	const folder = "ri.compass.main.folder.proj-demo";
	const created = await api("POST", "/forms/v1/create", {
		origin: customers,
		parentFolderRid: folder,
		name: "Listed intake",
	});
	const formId = created.body.formId as string;
	const listed = (await folderChildren(folder)).find((c) => c.rid === formId);
	expect(listed).toMatchObject({ name: "Listed intake", type: "foundry-form" });

	const autosaved = await api("POST", "/forms/v1/create-autosaved", {
		origin: customers,
		parentFolderRid: folder,
		name: "Autosaved intake",
	});
	expect(
		(await folderChildren(folder)).some(
			(c) => c.rid === autosaved.body.formId,
		),
	).toBe(true);

	const orphan = await api("POST", "/forms/v1/create", {
		origin: customers,
		parentFolderRid: "ri.compass.main.folder.missing",
		name: "Orphan",
	});
	expect(resources.some((r) => r.rid === orphan.body.formId)).toBe(false);

	const renameUrl = new URL(
		`http://localhost/compass/api/resources/${formId}/name`,
	);
	await compass.handle({
		url: renameUrl,
		path: renameUrl.pathname,
		method: "POST",
		req: new Request(renameUrl, { method: "POST" }),
		body: async () => ({ name: "Renamed intake" }),
	});
	const renamed = await api("GET", `/definitions/v1/latest/${formId}/V1`);
	expect(renamed.body.resourceMetadata.name).toBe("Renamed intake");

	await api("DELETE", "/forms/v1", [formId, autosaved.body.formId]);
	const after = (await folderChildren(folder)).map((c) => c.rid);
	expect(after).not.toContain(formId);
	expect(after).not.toContain(autosaved.body.formId);
});

test("createForm rejects unknown origins and names missing forms", async () => {
	const noName = await api("POST", "/forms/v1/create", { origin: customers });
	expect(noName.status).toBe(200);
	const named = await api(
		"GET",
		`/definitions/v1/latest/${noName.body.formId}/V1`,
	);
	expect(named.body.resourceMetadata.name).toBe("Untitled form");
	const noOrigin = await api("POST", "/forms/v1/create", { name: "x" });
	expect(noOrigin.status).toBe(400);
	expect(noOrigin.body.errorName).toBe(
		"FormDefinition:CreateFormForOriginNotAllowed",
	);
	const unknown = await api("POST", "/forms/v1/create", {
		origin: { type: "objectType", objectType: { objectTypeId: "nope" } },
		name: "x",
	});
	expect(unknown.status).toBe(400);
});

test("versions, publishing and unpublishing", async () => {
	const { body } = await api("POST", "/forms/v1/create", {
		origin: customers,
		name: "Versioned",
	});
	const formId = body.formId as string;

	const missing = await api("GET", `/definitions/v1/published/${formId}/V1`);
	expect(missing.status).toBe(404);
	expect(missing.body.errorName).toBe("FormDefinition:NotFoundOrNoPermission");

	const sheet = {
		name: "Versioned",
		fields: [{ uri: "name", name: "Name", type: "Text" }],
		sheets: [],
	};
	const next = await api("POST", `/definitions/v1/${formId}`, {
		versionName: "second",
		origin: customers,
		sheetConfig: { sheet, sheetConfigVersion: "V1" },
	});
	expect(next.body).toEqual({ formId, formVersion: 2 });

	const v2 = await api("GET", `/definitions/v1/${formId}/2/V1`);
	expect(v2.body.definition.sheetConfig.sheet.fields[0].uri).toBe("name");

	const update = await api("PUT", `/definitions/v1/${formId}/1`, {
		sheetConfig: {
			sheet: { ...sheet, name: "edited" },
			sheetConfigVersion: "V1",
		},
		versionName: "first",
		formFlags: { frontend: {}, backend: {} },
	});
	expect(update.status).toBe(204);
	const v1 = await api("GET", `/definitions/v1/${formId}/1/V1`);
	expect(v1.body.definition.sheetConfig.sheet.name).toBe("edited");

	expect(
		(
			await api("PUT", `/definitions/v1/versionName/${formId}/2`, {
				versionName: "renamed",
			})
		).status,
	).toBe(204);
	expect(
		(
			await api("PUT", `/definitions/v1/origin/${formId}/2`, {
				origin: customers,
			})
		).status,
	).toBe(204);

	expect((await api("POST", `/forms/v1/publish/${formId}/2`)).status).toBe(204);
	const published = await api("GET", `/definitions/v1/published/${formId}/V1`);
	expect(published.body.locator.formVersion).toBe(2);
	const bulk = await api("POST", "/definitions/v1/published/bulk/V1", [
		formId,
		"ri.fforms.main.form.none",
	]);
	expect(Object.keys(bulk.body)).toEqual([formId]);

	const list = await api("GET", `/metadata/v1/${formId}`);
	expect(
		list.body.map((m: any) => [
			m.locator.formVersion,
			m.metadata.isPublished,
			m.metadata.versionMetadata.versionName,
		]),
	).toEqual([
		[2, true, "renamed"],
		[1, false, "first"],
	]);

	expect((await api("DELETE", `/forms/v1/publish/${formId}`)).status).toBe(204);
	expect(
		(await api("GET", `/definitions/v1/published/${formId}/V1`)).status,
	).toBe(404);
	expect((await api("POST", `/forms/v1/publish/${formId}/9`)).status).toBe(404);
});

test("deleteForms removes created and derived forms", async () => {
	const { body } = await api("POST", "/forms/v1/create", {
		origin: customers,
		name: "Doomed",
	});
	const formId = body.formId as string;
	expect((await api("DELETE", "/forms/v1", [formId])).status).toBe(204);
	expect((await api("GET", `/metadata/v1/${formId}`)).body).toEqual([]);
	expect((await api("GET", `/definitions/v1/latest/${formId}/V1`)).status).toBe(
		404,
	);
});

test("bulk create, get and update write through to the dataset", async () => {
	const formId = "ri.fforms.main.form.customers";
	const objectId = "ri.phonograph2-objects.main.object.customers.9001";
	const created = await api("POST", "/entries/v1/bulk/create", {
		[formId]: [
			{
				type: "phonograph",
				phonograph: {
					properties: {
						customer_id: str("9001"),
						name: str("Zed Quill"),
						segment: str("smb"),
					},
					links: {},
				},
			},
		],
	});
	expect(created.status).toBe(200);
	expect(created.body[formId]).toEqual([
		{ type: "phonograph", phonograph: { objectId } },
	]);
	expect(csv()).toContain("9001,Zed Quill");

	const got = await api("POST", "/entries/v1/bulk/get", {
		[formId]: [{ type: "phonograph", phonograph: { objectId } }],
	});
	const entry = got.body[formId][0].phonograph;
	expect(entry.entryId.objectId).toBe(objectId);
	expect(entry.values.name.value.stringValue).toBe("Zed Quill");
	expect(entry.editsVersion).toBe("1");

	const single = await api("POST", `/entries/v1/${formId}/get`, [
		{ type: "phonograph", phonograph: { objectId } },
	]);
	expect(single.body).toHaveLength(1);

	const updated = await api("POST", "/entries/v1/bulk/update", {
		[formId]: [
			{
				type: "phonograph",
				phonograph: {
					links: {},
					objectId,
					baseVersion: entry.baseVersion,
					editsVersion: entry.editsVersion,
					entityVersion: entry.entityVersion,
					properties: { name: str("Zed Q") },
				},
			},
		],
	});
	expect(updated.status).toBe(200);
	expect(csv()).toContain("9001,Zed Q");
	expect(csv()).not.toContain("Zed Quill");

	const stale = await api("POST", "/entries/v1/bulk/update", {
		[formId]: [
			{
				type: "phonograph",
				phonograph: {
					links: {},
					objectId,
					baseVersion: "1",
					editsVersion: "1",
					entityVersion: "1",
					properties: { name: str("Late") },
				},
			},
		],
	});
	expect(stale.status).toBe(409);
	expect(stale.body.errorName).toBe("Phonograph2:EditsVersionMismatch");
});

test("bulk create reports duplicates and unknown columns", async () => {
	const formId = "ri.fforms.main.form.customers";
	const duplicate = await api("POST", "/entries/v1/bulk/create", {
		[formId]: [
			{
				type: "phonograph",
				phonograph: { properties: { customer_id: str("1") }, links: {} },
			},
		],
	});
	expect(duplicate.status).toBe(409);
	expect(duplicate.body.errorName).toBe("Phonograph2:RowAlreadyExists");

	const columns = await api("POST", "/entries/v1/bulk/create", {
		[formId]: [
			{
				type: "phonograph",
				phonograph: {
					properties: { customer_id: str("9100"), bogus: str("x") },
					links: {},
				},
			},
		],
	});
	expect(columns.status).toBe(400);
	expect(columns.body.errorName).toBe("Phonograph2:ColumnsNotFound");
	expect(csv()).not.toContain("9100");

	const unknownForm = await api("POST", "/entries/v1/bulk/create", {
		"ri.fforms.main.form.none": [],
	});
	expect(unknownForm.status).toBe(404);
});

test("permissions answer for forms and origins", async () => {
	const types = await api("GET", "/permissions/v1");
	expect(types.body).toContain("OBJECT_TYPE");

	const withOrigin = await api(
		"POST",
		"/permissions/v1/form/ri.fforms.main.form.customers",
		customers,
	);
	expect(withOrigin.body.canManageFormOnOrigin).toBe(true);
	expect(withOrigin.body.canManageForm).toBe(true);
	expect(withOrigin.body.canEditUnpublished).toBe(true);
	expect(withOrigin.body.canCreateNewUnpublishedVersion).toBe(true);

	const without = await api(
		"POST",
		"/permissions/v1/form/ri.fforms.main.form.customers",
	);
	expect(without.body.canManageFormOnOrigin).toBeUndefined();

	const manage = await api("POST", "/permissions/v1/manage-origin", customers);
	expect(manage.body).toBe(true);
});

test("proxy search lists distinct column values", async () => {
	const rid = customersRid();
	const all = await api("POST", "/proxySearch/v1/searchDatasetColumn", {
		datasetRid: rid,
		columnName: "segment",
		filters: [],
		queryString: "",
		optionsCountLimit: 30,
	});
	expect(all.status).toBe(200);
	const options = all.body.options as string[];
	expect(options.length).toBeGreaterThan(1);
	expect(new Set(options).size).toBe(options.length);

	const typed = await api("POST", "/proxySearch/v1/searchDatasetColumn", {
		datasetRid: rid,
		columnName: "name",
		filters: [],
		queryString: "maya",
		optionsCountLimit: 30,
	});
	expect(typed.body.options).toEqual(["Maya Okafor"]);

	const filtered = await api("POST", "/proxySearch/v1/searchDatasetColumn", {
		datasetRid: rid,
		columnName: "name",
		filters: [
			{
				type: "columnValueFilter",
				columnName: "segment",
				input: [options[0]],
				values: [options[0]],
			},
		],
		queryString: "",
		optionsCountLimit: 2,
	});
	expect(filtered.body.options.length).toBeLessThanOrEqual(2);
	expect(filtered.body.options.length).toBeGreaterThan(0);

	const missing = await api("POST", "/proxySearch/v1/searchDatasetColumn", {
		datasetRid: "ri.foundry.main.dataset.none",
		columnName: "x",
		filters: [],
		queryString: "",
		optionsCountLimit: 3,
	});
	expect(missing.body.errorName).toBe("FormsProxySearch:DatasetNotIndexed");

	const illegal = await api("POST", "/proxySearch/v1/searchDatasetColumn", {
		datasetRid: rid,
		columnName: "name",
		filters: [],
		queryString: "a\\b",
		optionsCountLimit: 3,
	});
	expect(illegal.body.errorName).toBe(
		"FormsProxySearch:IllegalCharactersInQueryString",
	);
	expect(illegal.body.parameters.illegalCharacters).toEqual(["\\"]);
}, 60_000);

const upload = async (formId: string, query: Record<string, string>) => {
	const path = `/fforms-server/api/entries/v1/${formId}/attachment/create`;
	const url = new URL(`http://localhost${path}`);
	for (const [key, value] of Object.entries(query))
		url.searchParams.set(key, value);
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/octet-stream" },
		body: "hello attachment",
	});
	const response = await fforms.handle({
		req,
		url,
		path,
		method: "POST",
		body: async () => ({}),
	});
	if (!response) throw new Error("upload unhandled");
	return { status: response.status, body: await response.json() };
};

test("attachments upload as drafts and finalize into the upload folder", async () => {
	const folder = "ri.compass.main.folder.proj-demo";
	const created = await api("POST", "/forms/v1/create", {
		origin: customers,
		parentFolderRid: folder,
		name: "Attachment intake",
	});
	const formId = created.body.formId as string;

	const missing = await upload(formId, { fieldUri: "name" });
	expect(missing.status).toBe(400);

	const draft = await upload(formId, {
		fieldUri: "name",
		filename: "note.txt",
		fileSize: "16",
		contentType: "text/plain",
	});
	expect(draft.status).toBe(200);
	const rid = draft.body as string;
	expect(rid).toStartWith("ri.blobster.main.blob.");
	expect(resources.some((r) => r.rid === rid)).toBe(false);

	const blobUrl = new URL(`http://localhost/blobster/api/salt/${rid}`);
	const blob = await blobster.handle({
		req: new Request(blobUrl),
		url: blobUrl,
		path: blobUrl.pathname,
		method: "GET",
		body: async () => ({}),
	});
	expect(await blob?.text()).toBe("hello attachment");

	const foreign = await api("POST", "/entries/v1/bulk/create", {
		"ri.fforms.main.form.customers": [
			{
				type: "phonograph",
				phonograph: {
					properties: {
						customer_id: str("9300"),
						name: {
							type: "createAttachmentValue",
							createAttachmentValue: { attachmentRids: [rid] },
						},
					},
					links: {},
				},
			},
		],
	});
	expect(foreign.status).toBe(400);
	expect(csv()).not.toContain("9300");

	const saved = await api("POST", "/entries/v1/bulk/create", {
		[formId]: [
			{
				type: "phonograph",
				phonograph: {
					properties: {
						customer_id: str("9301"),
						name: {
							type: "createAttachmentValue",
							createAttachmentValue: { attachmentRids: [rid] },
						},
					},
					links: {},
				},
			},
		],
	});
	expect(saved.status).toBe(200);
	expect(csv()).toContain(`9301,${rid}`);
	const listed = (await folderChildren(folder)).find((c) => c.rid === rid);
	expect(listed).toMatchObject({ name: "note.txt" });

	const plainDraft = await upload(formId, {
		fieldUri: "email",
		filename: "plain.txt",
		contentType: "text/plain",
	});
	const plainRid = plainDraft.body as string;
	const plainSaved = await api("POST", "/entries/v1/bulk/create", {
		[formId]: [
			{
				type: "phonograph",
				phonograph: {
					properties: { customer_id: str("9302"), email: str(plainRid) },
					links: {},
				},
			},
		],
	});
	expect(plainSaved.status).toBe(200);
	expect(
		(await folderChildren(folder)).find((c) => c.rid === plainRid),
	).toMatchObject({ name: "plain.txt" });
});

test("entries add links through foreign keys on either side", async () => {
	const ordersForm = "ri.fforms.main.form.orders";
	const customer = "ri.phonograph2-objects.main.object.customers.2";
	const ordersCsv = () =>
		filesOf(
			resources.find((r) => r.type === "dataset" && r.name === "orders")
				?.rid ?? "",
		).find((f) => f.path.endsWith(".csv"))?.content ?? "";

	const created = await api("POST", "/entries/v1/bulk/create", {
		[ordersForm]: [
			{
				type: "phonograph",
				phonograph: {
					properties: { order_id: str("9400"), status: str("new") },
					links: {
						"customer-orders": {
							linkChanges: [
								{
									linkedObjectRid: customer,
									changeType: { type: "linkAdded", linkAdded: {} },
								},
							],
						},
					},
				},
			},
		],
	});
	expect(created.status).toBe(200);
	expect(ordersCsv()).toContain("\n9400,2,");

	const reverse = await api("POST", "/entries/v1/bulk/create", {
		"ri.fforms.main.form.customers": [
			{
				type: "phonograph",
				phonograph: {
					properties: { customer_id: str("9401"), name: str("Link Test") },
					links: {
						"customer-orders": {
							linkChanges: [
								{
									linkedObjectRid:
										"ri.phonograph2-objects.main.object.orders.9400",
									changeType: { type: "linkAdded", linkAdded: {} },
								},
							],
						},
					},
				},
			},
		],
	});
	expect(reverse.status).toBe(200);
	expect(ordersCsv()).toContain("\n9400,9401,");

	const unknown = await api("POST", "/entries/v1/bulk/create", {
		[ordersForm]: [
			{
				type: "phonograph",
				phonograph: {
					properties: { order_id: str("9402") },
					links: {
						"customer-orders": {
							linkChanges: [
								{
									linkedObjectRid:
										"ri.phonograph2-objects.main.object.customers.nobody",
									changeType: { type: "linkAdded", linkAdded: {} },
								},
							],
						},
					},
				},
			},
		],
	});
	expect(unknown.status).toBe(400);
	expect(ordersCsv()).not.toContain("9402");
});

test("permissions follow compass roles on the form, its project and its origin", async () => {
	const folder = "ri.compass.main.folder.proj-demo";
	const datasetRid = customersRid();
	const created = await api("POST", "/forms/v1/create", {
		origin: customers,
		parentFolderRid: folder,
		name: "Role checked",
	});
	const formId = created.body.formId as string;
	const derived = "ri.fforms.main.form.customers";
	const as = async <T>(
		user: { id: string; username: string; displayName: string; email: string },
		run: () => Promise<T>,
	) => userContext.run({ ...user, isAdmin: false }, run);
	const stamp = Date.now();
	const stranger = await createUser({ username: `ff-stranger-${stamp}` });
	const viewer = await createUser({ username: `ff-viewer-${stamp}` });
	const editor = await createUser({ username: `ff-editor-${stamp}` });
	const grant = (role: string, id: string) => ({
		role,
		principal: { type: "USER" as const, id },
	});
	const saved = {
		folder: state.roleGrants[folder],
		dataset: state.roleGrants[datasetRid],
	};
	state.roleGrants[folder] = [
		grant("compass:view", viewer.id),
		grant("compass:edit", editor.id),
	];
	state.roleGrants[datasetRid] = [
		grant("compass:view", viewer.id),
		grant("compass:edit", editor.id),
	];
	try {
		const hidden = await as(stranger, () =>
			api("GET", `/definitions/v1/latest/${formId}/V1`),
		);
		expect(hidden.status).toBe(404);
		const strangerPermissions = await as(stranger, () =>
			api("POST", `/permissions/v1/form/${formId}`, customers),
		);
		expect(strangerPermissions.body).toEqual({
			canManageForm: false,
			canEditUnpublished: false,
			canCreateNewUnpublishedVersion: false,
			canManageFormOnOrigin: false,
		});
		const strangerTypes = await as(stranger, () =>
			api("GET", "/permissions/v1"),
		);
		expect(strangerTypes.body).toEqual(["NO_ORIGIN"]);
		const strangerEntries = await as(stranger, () =>
			api("POST", `/entries/v1/${derived}/get`, [
				{
					type: "phonograph",
					phonograph: {
						objectId: "ri.phonograph2-objects.main.object.customers.1",
					},
				},
			]),
		);
		expect(strangerEntries.body).toEqual([]);
		const strangerCreate = await as(stranger, () =>
			api("POST", "/forms/v1/create", {
				origin: customers,
				parentFolderRid: folder,
				name: "Not allowed",
			}),
		);
		expect(strangerCreate.status).toBe(403);

		const viewerPermissions = await as(viewer, () =>
			api("POST", `/permissions/v1/form/${formId}`, customers),
		);
		expect(viewerPermissions.body).toEqual({
			canManageForm: false,
			canEditUnpublished: false,
			canCreateNewUnpublishedVersion: false,
			canManageFormOnOrigin: false,
		});
		const viewerRead = await as(viewer, () =>
			api("GET", `/definitions/v1/latest/${formId}/V1`),
		);
		expect(viewerRead.status).toBe(200);
		const viewerPublish = await as(viewer, () =>
			api("POST", `/forms/v1/publish/${formId}/1`),
		);
		expect(viewerPublish.status).toBe(403);
		const viewerEntry = await as(viewer, () =>
			api("POST", "/entries/v1/bulk/create", {
				[derived]: [
					{
						type: "phonograph",
						phonograph: {
							properties: { customer_id: str("9500") },
							links: {},
						},
					},
				],
			}),
		);
		expect(viewerEntry.status).toBe(403);
		expect(csv()).not.toContain("\n9500,");

		const editorPermissions = await as(editor, () =>
			api("POST", `/permissions/v1/form/${formId}`, customers),
		);
		expect(editorPermissions.body).toEqual({
			canManageForm: false,
			canEditUnpublished: true,
			canCreateNewUnpublishedVersion: true,
			canManageFormOnOrigin: true,
		});
		const editorTypes = await as(editor, () => api("GET", "/permissions/v1"));
		expect(editorTypes.body).toEqual(["OBJECT_TYPE", "FUSION", "NO_ORIGIN"]);
		const editorPublish = await as(editor, () =>
			api("POST", `/forms/v1/publish/${formId}/1`),
		);
		expect(editorPublish.status).toBe(204);
		const editorDelete = await as(editor, () =>
			api("DELETE", "/forms/v1", [formId]),
		);
		expect(editorDelete.status).toBe(403);
		const editorEntry = await as(editor, () =>
			api("POST", "/entries/v1/bulk/create", {
				[derived]: [
					{
						type: "phonograph",
						phonograph: {
							properties: { customer_id: str("9501") },
							links: {},
						},
					},
				],
			}),
		);
		expect(editorEntry.status).toBe(200);

		const owner = await api("POST", `/permissions/v1/form/${formId}`);
		expect(owner.body.canManageForm).toBe(true);
		expect((await api("DELETE", "/forms/v1", [formId])).status).toBe(204);
	} finally {
		if (saved.folder) state.roleGrants[folder] = saved.folder;
		else delete state.roleGrants[folder];
		if (saved.dataset) state.roleGrants[datasetRid] = saved.dataset;
		else delete state.roleGrants[datasetRid];
	}
});
