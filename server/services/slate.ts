import { demoData } from "../lib/demo-data";
import { kvGet, kvWriter } from "../db";
import { authorize, READ, requireWrite, WRITE } from "../lib/access";
import { enforcing } from "../lib/authz";
import { currentUser } from "../lib/current-user";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { persistentMap } from "../lib/persistent-state";
import { me, now, resources } from "../lib/store";
import { json, type Service } from "../router";
import { handleAuthless } from "./authless-mode";

type SlateDocumentVisibility = "PRIVATE" | "TEAM" | "ORGANIZATION" | "PUBLIC";

type SlateDocument = {
	rid: string;
	permalink: string;
	name: string;
	description: string;
	parent: string | null;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	latestVersion: number;
	published: boolean;
	visibility: SlateDocumentVisibility;
	body: ReturnType<typeof emptyDocumentBody>;
};

const emptyDocumentBody = () => ({
	pages: {},
	routes: {},
	queries: {},
	partials: {},
	model: {
		canvas: { children: [] },
		customStylesheets: [],
		discoveredActions: [],
		datasetInfos: [],
		events: {},
		folderGroups: {},
		foundryFunctionInfos: [],
		functionInfos: [],
		functionLibraries: [],
		objectContexts: [],
		objectSets: [],
		styles: { css: "", darkThemeEnabled: false, less: "" },
		toolbar: { children: [], height: 40 },
		variables: {},
	},
});

const documents =
	((await kvGet<SlateDocument[]>("slate", "documents")) ?? []).map((document) => ({
		...document,
		visibility: document.visibility ?? "PRIVATE",
		body: document.body ?? emptyDocumentBody(),
	})) as SlateDocument[];

const resourceFromDocument = (document: SlateDocument) => ({
	rid: document.rid,
	name: document.name,
	type: "slate-document" as const,
	parent: document.parent,
	createdBy: document.createdBy,
	createdAt: document.createdAt,
	updatedAt: document.updatedAt,
	description: document.description,
});

const upsertResource = (document: SlateDocument) => {
	const index = resources.findIndex((resource) => resource.rid === document.rid);
	const resource = resourceFromDocument(document);
	if (index >= 0) resources[index] = resource;
	else resources.push(resource);
};

for (const document of documents) upsertResource(document);

const saveDocuments = kvWriter("slate", "documents", () => documents);
const { map: customResources, save: saveCustomResources } = await persistentMap<
	string,
	{ content: string; version: number }
>("slate", "custom-resources");
const { map: userStorage, save: saveUserStorage } = await persistentMap<
	string,
	unknown
>("slate", "application-user-storage");
const { map: dataSourceGrants, save: saveDataSourceGrants } =
	await persistentMap<
		string,
		{ condition: Record<string, unknown>; operations: string[] }[]
	>("slate", "data-source-permissions");

type SlateDatasource = {
	rid: string;
	name: string;
	parentNamespaceRid: string;
	organizationMarkingIds: string[];
	datasourceInformation: { type: "serviceApi"; serviceApi: { templateId: string; conjureYml: string[]; endpoints: { httpMethod: string; path: string; enabled: boolean }[] } };
};

const { map: datasourcesV2, save: saveDatasourcesV2 } = await persistentMap<string, SlateDatasource>("slate", "datasources-v2");
const namespaceExists = (rid: string) => resources.some((resource) => resource.rid === rid && resource.type === "compass-folder");
const datasourceEndpoints = (sources: string[]) => {
	const endpoints: SlateDatasource["datasourceInformation"]["serviceApi"]["endpoints"] = [];
	for (const source of sources) {
		const parsed = Bun.YAML.parse(source) as any;
		for (const service of Object.values(parsed?.services ?? {}) as any[]) {
			const basePath = typeof service?.["base-path"] === "string" && service["base-path"] !== "/" ? service["base-path"].replace(/\/+$/, "") : "";
			for (const endpoint of Object.values(service?.endpoints ?? {}) as any[]) {
				const raw = typeof endpoint?.http === "string" ? endpoint.http.match(/^(GET|POST|PUT|DELETE|PATCH)\s+(\S+)$/i) : typeof endpoint?.http?.method === "string" && typeof endpoint?.http?.path === "string" ? [null, endpoint.http.method, endpoint.http.path] : null;
				if (!raw) continue;
				const joined = `${basePath}/${raw[2].replace(/^\/+/, "")}`.replace(/\/+/g, "/");
				endpoints.push({ httpMethod: raw[1].toUpperCase(), path: joined.startsWith("/") ? joined : `/${joined}`, enabled: true });
			}
		}
	}
	return endpoints;
};

type DataSourceCondition =
	| { type: "UserCondition"; users: string[] }
	| { type: "GroupCondition"; groups: string[] }
	| { type: "AlwaysTrueCondition" };

const principalCondition = (principal: {
	id?: unknown;
	type?: unknown;
}): DataSourceCondition => {
	if (principal.type === "GROUP")
		return { type: "GroupCondition", groups: [String(principal.id)] };
	if (principal.type === "USER")
		return { type: "UserCondition", users: [String(principal.id)] };
	return { type: "AlwaysTrueCondition" };
};

const sameCondition = (a: Record<string, unknown>, b: DataSourceCondition) =>
	JSON.stringify(a) === JSON.stringify(b);

const canManageDataSource = (name: string) => {
	const user = currentUser();
	if (user.isAdmin) return true;
	return (dataSourceGrants.get(name) ?? []).some(
		(grant) =>
			grant.operations.includes("owner") &&
			grant.condition.type === "UserCondition" &&
			Array.isArray(grant.condition.users) &&
			grant.condition.users.includes(user.id),
	);
};

const userStorageKey = (id: string) => `${currentUser().id}:${id}`;

const dataSourcePermissions = (name: string) =>
	dataSourceGrants.get(name) ?? [
		{
			condition: { type: "UserCondition", users: [me.id] },
			operations: ["owner"],
		},
	];

const documentHeaders = (doc: SlateDocument) => ({
	"x-slate-document-allow-edit": "true",
	"x-slate-document-always-publish-latest-version": "false",
	"x-slate-document-version": String(doc.latestVersion),
	"x-slate-document-name-url-escaped": encodeURI(doc.name),
});

const slateUser = () => {
	const user = currentUser();
	return {
		id: me.id,
		username: me.username,
		displayName: me.displayName,
		email: me.email,
		realm: "fossantir",
		roles: [
			"ROLE_USER",
			"ROLE_EDITOR",
			"ROLE_WORKFLOW_CREATOR",
			...(user.isAdmin ? ["ROLE_ADMIN"] : []),
		],
	};
};

const view = (d: SlateDocument) => ({
	rid: d.rid,
	resourceId: d.rid,
	locator: d.rid.split(".").at(-1) ?? d.rid,
	permalink: d.permalink,
	name: d.name,
	description: d.description,
	parent: d.parent,
	createdBy: d.createdBy,
	createdAt: d.createdAt,
	updatedAt: d.updatedAt,
	updatedBy: me.id,
	lastModifiedDate: d.updatedAt,
	latestVersion: d.latestVersion,
	publishedVersion: d.published ? d.latestVersion : null,
	published: d.published,
	visibility: d.visibility,
	documentType: "APPLICATION",
	applicationType: "SLATE",
	path: `/Home/${d.name}`,
	branches: [],
	discoveredActions: [],
	operations: ["slate:view", "slate:edit", "slate:admin"],
	operationsCanWrite: ["slate:edit", "slate:admin"],
	operationsCanAdmin: ["slate:admin"],
	alwaysPublishLatestVersion: false,
	application: {
		rid: d.rid,
		name: d.name,
		version: d.latestVersion,
		published: d.published,
	},
});

const documentBody = (doc: SlateDocument) => ({
	...view(doc),
	...doc.body,
	discoveredActions: [],
});

const SHARED_VISIBILITY = new Set<SlateDocumentVisibility>(["TEAM", "ORGANIZATION", "PUBLIC"]);

const canRead = async (document: SlateDocument) => {
	const user = currentUser();
	if (user.isAdmin || document.createdBy === user.id) return true;
	if (!(await authorize(document.rid, READ, user)).allowed) return false;
	return enforcing() || SHARED_VISIBILITY.has(document.visibility);
};

const canWrite = async (document: SlateDocument) => {
	const user = currentUser();
	if (user.isAdmin || document.createdBy === user.id) return true;
	if (!enforcing()) return false;
	return (await authorize(document.rid, WRITE, user)).allowed;
};

const readableDocuments = async () => {
	const visible: SlateDocument[] = [];
	for (const document of documents) if (await canRead(document)) visible.push(document);
	return visible;
};

const documentNotFound = (id: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Slate:DocumentNotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { documentRid: id },
		},
		{ status: 404 },
	);

const listResponse = async () => ({ documents: (await readableDocuments()).map(view), nextPageToken: null });

const parseVisibility = (
	value: string | null | undefined,
): SlateDocumentVisibility => {
	if (value === "PUBLIC") return "PUBLIC";
	if (value === "ORGANIZATION") return "ORGANIZATION";
	if (value === "TEAM") return "TEAM";
	return "PRIVATE";
};

const templateGroups = [
	{
		id: "custom-templates",
		name: "Custom templates",
		templates: [
			{
				id: "blank-application",
				name: "Blank application",
				description: "Start from an empty Slate application.",
				category: "APPLICATION",
				templateName: "Blank application",
				templateDescription: "Start from an empty Slate application.",
				image: "/slate/api/templates/custom-templates/image",
			},
		],
	},
];

const functionLibraries = !demoData() ? [] : [
	{
		id: "ri.function-library.main.demo.math",
		name: "Demo math",
		description: "Example functions for Slate bindings.",
		functions: [
			{ id: "sum", name: "sum" },
			{ id: "average", name: "average" },
		],
	},
];

const dataSources = !demoData() ? [] : [
	{
		id: "ri.slate.main.data-source.sample-orders",
		name: "Sample orders",
		type: "DATASET",
		rid: "ri.foundry.main.dataset.sample-orders",
		deprecated: false,
	},
];

const svc: Service = {
	name: "slate",
	prefix: "/slate/api",
	handle: async ({ req, path, method, body, url }) => {
		const rest = path.slice("/slate/api".length).replace(/\/+$/, "");
		const [, collection, id, ...tail] = rest.split("/").map(decodeURIComponent);
		const isCollection =
			collection === "documents" ||
			collection === "applications" ||
			collection === "v2";

		if (rest === "" || rest === "/health" || rest === "/status")
			return json({ status: "HEALTHY" });

		if (collection === "datasourceV2") {
			if (method === "GET" && id === "templates" && tail.length === 1) {
				if (!namespaceExists(tail[0])) return resourceNotFound("Compass:NotFound", { rid: tail[0] });
				const templates = new Set(["service-api", ...[...datasourcesV2.values()].filter((item) => item.parentNamespaceRid === tail[0]).map((item) => item.datasourceInformation.serviceApi.templateId)]);
				return json([...templates].map((templateId) => ({ id: templateId, displayName: templateId === "service-api" ? "Service API" : templateId })));
			}
			if (method === "GET" && id && tail.length === 0) {
				if (!namespaceExists(id)) return resourceNotFound("Compass:NotFound", { rid: id });
				return json([...datasourcesV2.values()].filter((item) => item.parentNamespaceRid === id));
			}
			if (method === "POST" && !id) {
				const input = await body();
				const info = input?.datasourceInformation?.serviceApi;
				if (typeof input?.name !== "string" || !input.name.trim() || typeof input?.parentNamespaceRid !== "string" || input?.datasourceInformation?.type !== "serviceApi" || typeof info?.templateId !== "string" || !Array.isArray(info?.conjureYml) || !info.conjureYml.every((entry: unknown) => typeof entry === "string")) return invalidArgument("Default:InvalidArgument", {});
				if (!namespaceExists(input.parentNamespaceRid)) return resourceNotFound("Compass:NotFound", { rid: input.parentNamespaceRid });
				let endpoints: ReturnType<typeof datasourceEndpoints>;
				try { endpoints = datasourceEndpoints(info.conjureYml); } catch { return invalidArgument("Default:InvalidArgument", { conjureYml: "invalid YAML" }); }
				const item: SlateDatasource = { rid: `ri.slate.main.datasource.${crypto.randomUUID()}`, name: input.name.trim(), parentNamespaceRid: input.parentNamespaceRid, organizationMarkingIds: Array.isArray(input.organizationMarkingIds) ? input.organizationMarkingIds : [], datasourceInformation: { type: "serviceApi", serviceApi: { templateId: info.templateId, conjureYml: info.conjureYml, endpoints } } };
				datasourcesV2.set(item.rid, item);
				await saveDatasourcesV2();
				return json(item);
			}
			if (method === "POST" && id && tail.length === 0) {
				const item = datasourcesV2.get(id);
				if (!item) return resourceNotFound("Default:NotFound", { datasourceRid: id });
				await requireWrite(item.parentNamespaceRid);
				const input = await body();
				const patches = input?.datasourceInformation?.serviceApi?.endpointPatches;
				if (input?.datasourceInformation?.type !== "serviceApi" || !Array.isArray(patches) || !patches.every((patch: any) => typeof patch?.httpMethod === "string" && typeof patch?.path === "string" && typeof patch?.enabled === "boolean")) return invalidArgument("Default:InvalidArgument", {});
				const endpoints = item.datasourceInformation.serviceApi.endpoints.map((endpoint) => patches.find((patch: any) => patch.httpMethod === endpoint.httpMethod && patch.path === endpoint.path) ?? endpoint);
				datasourcesV2.set(id, { ...item, datasourceInformation: { ...item.datasourceInformation, serviceApi: { ...item.datasourceInformation.serviceApi, endpoints } } });
				await saveDatasourcesV2();
				return json(datasourcesV2.get(id));
			}
		}

		if (rest === "/users/me") return json(slateUser());

		if (rest === "/config") return json({ instance: "main" });

		if (collection === "templates" && method === "GET") {
			if (id === "custom-templates" && tail[0] === "image")
				return new Response(
					new Uint8Array([
						0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00,
						0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00,
						0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
						0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63,
						0xf8, 0xcf, 0xc0, 0x00, 0x00, 0x03, 0x01, 0x01, 0x00, 0xc9, 0xfe,
						0x92, 0xef, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
						0x42, 0x60, 0x82,
					]),
					{ headers: { "content-type": "image/png" } },
				);
			return json(templateGroups);
		}

		if (collection === "authless-mode" && id && !tail.length)
			return handleAuthless({ req, path, method, body, url });

		if (
			collection === "function-libraries" &&
			id === "list" &&
			method === "GET"
		)
			return json(functionLibraries);

		if (collection === "data-sources") {
			if (tail[0] === "view-mode-deprecations" && method === "GET")
				return json(
					dataSources
						.filter((source) => source.deprecated)
						.map((source) => source.name),
				);
			if (tail[0] === "permission" && id && method === "GET")
				return json(dataSourcePermissions(id));
			if (tail[0] === "patch" && id && method === "POST") {
				if (!canManageDataSource(id)) return permissionDenied("Default:PermissionDenied", { dataSourceName: id });
				const patches = await body();
				if (!Array.isArray(patches))
					return json(
						{
							errorCode: "INVALID_ARGUMENT",
							errorName: "Slate:InvalidDataSourcePermissionPatch",
							errorInstanceId: crypto.randomUUID(),
							parameters: { dataSourceName: id },
						},
						{ status: 400 },
					);
				const grants = dataSourcePermissions(id).map((grant) => ({
					condition: grant.condition,
					operations: [...grant.operations],
				}));
				for (const patch of patches) {
					const role = String(patch?.roleGrant?.role ?? "");
					if (!role) continue;
					const condition = principalCondition(
						patch.roleGrant.principal ?? {},
					);
					const existing = grants.find((grant) =>
						sameCondition(grant.condition, condition),
					);
					if (patch.patchOperation === "REMOVE") {
						if (existing)
							existing.operations = existing.operations.filter(
								(operation) => operation !== role,
							);
						continue;
					}
					if (!existing) {
						grants.push({ condition, operations: [role] });
						continue;
					}
					if (!existing.operations.includes(role))
						existing.operations.push(role);
				}
				dataSourceGrants.set(
					id,
					grants.filter((grant) => grant.operations.length),
				);
				await saveDataSourceGrants();
				return new Response(null, { status: 204 });
			}
			if (method === "GET") return json(dataSources);
		}

		if (collection === "current-users" && method === "GET")
			return json([slateUser()]);

		if (collection === "application-user-storage" && id) {
			if (method === "GET")
				return json(
					userStorage.get(userStorageKey(id)) ?? {
						favoritePageIds: [],
						recentPageIds: [],
						collapsedPanelIds: [],
					},
				);
			if (method === "PUT") {
				userStorage.set(userStorageKey(id), (await body()) ?? {});
				await saveUserStorage();
				return json({});
			}
		}

		if (collection === "custom-resources" && id) {
			const resource = customResources.get(id) ?? { content: "", version: 0 };
			if (method === "GET")
				return new Response(resource.content, {
					headers: {
						"content-type": "text/plain; charset=utf-8",
						"x-slate-custom-resource-version": String(resource.version),
					},
				});
			if (method === "PUT") {
				if (!currentUser().isAdmin) return permissionDenied("Default:PermissionDenied", { name: id });
				if (Number(url.searchParams.get("version")) !== resource.version)
					return json(
						{
							errorCode: "CONFLICT",
							errorName: "Slate:CustomResourceVersionConflict",
							errorInstanceId: crypto.randomUUID(),
							parameters: { name: id },
						},
						{ status: 409 },
					);
				customResources.set(id, {
					content: await req.text(),
					version: resource.version + 1,
				});
				saveCustomResources();
				return json({});
			}
		}

		if (collection === "permalinks" && id && method === "GET") {
			const doc = documents.find((document) => document.permalink === id);
			if (!doc || !(await canRead(doc)))
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "Slate:DocumentNotFound",
						errorInstanceId: crypto.randomUUID(),
						parameters: { permalink: id },
					},
					{ status: 404 },
				);
			return new Response(doc.rid.split(".").at(-1), {
				headers: { "content-type": "text/plain; charset=utf-8" },
			});
		}

		if (!isCollection) return undefined;

		if (!id) {
			if (method === "GET")
				return json(collection === "v2" ? await listResponse() : (await readableDocuments()).map(view));
			if (method !== "POST") return undefined;
			const payload = (await body()) ?? {};
			const stamp = now();
			const documentId = crypto.randomUUID();
			const permalink =
				url.searchParams.get("permalink") ?? payload.permalink ?? documentId;
			if (documents.some((document) => document.permalink === permalink))
				return json(
					{
						errorCode: "CONFLICT",
						errorName: "Slate:PermalinkAlreadyExists",
						errorInstanceId: crypto.randomUUID(),
						parameters: { permalink },
					},
					{ status: 409 },
				);
			const doc: SlateDocument = {
				rid: `ri.slate.main.document.${documentId}`,
				permalink,
				name: url.searchParams.get("documentName") ?? payload.name ?? "Untitled",
				description: payload.description ?? "",
				parent:
					url.searchParams.get("parentRid") ??
					payload.parent ??
					payload.parentRid ??
					null,
				createdBy: me.id,
				createdAt: stamp,
				updatedAt: stamp,
				latestVersion: 1,
				published: false,
				visibility: parseVisibility(
					url.searchParams.get("documentVisibility") ?? payload.documentVisibility,
				),
				body: payload.pages || payload.routes || payload.queries || payload.partials || payload.model
					? {
						...emptyDocumentBody(),
						pages: payload.pages ?? {},
						routes: payload.routes ?? {},
						queries: payload.queries ?? {},
						partials: payload.partials ?? {},
						model: {
							...emptyDocumentBody().model,
							...(payload.model ?? {}),
						},
					}
					: emptyDocumentBody(),
			};
			documents.push(doc);
			upsertResource(doc);
			await saveDocuments();
			saveDocuments();
			if (url.searchParams.has("documentName"))
				return new Response(documentId, {
					headers: { "content-type": "text/plain; charset=utf-8" },
				});
			return json(view(doc));
		}

		if (id === "search" || id === "list") return json(await listResponse());

		const doc = documents.find(
			(d) => d.rid === id || d.rid.split(".").at(-1) === id,
		);
		if (!doc || !(await canRead(doc))) return documentNotFound(id);
		if ((method === "PUT" || method === "PATCH" || method === "DELETE") && !(await canWrite(doc)))
			return permissionDenied("Default:PermissionDenied", { documentRid: doc.rid });

		if (tail[0] === "permalink" && method === "GET")
			return new Response(doc.permalink, {
				headers: { "content-type": "text/plain; charset=utf-8" },
			});

		if (tail[0] === "latestVersion" && method === "GET")
			return json(
				{
					version: doc.latestVersion,
					name: doc.name,
					lastModifiedDate: doc.updatedAt,
				},
				{ headers: documentHeaders(doc) },
			);

		if (tail[0] === "versions")
			return json([
				{
					version: doc.latestVersion,
					createdAt: doc.createdAt,
					createdBy: doc.createdBy,
				},
			]);
		if (tail[0] === "permissions")
			return json({ canView: true, canEdit: await canWrite(doc), visibility: doc.visibility });

		if (method === "DELETE") {
			documents.splice(documents.indexOf(doc), 1);
			const resourceIndex = resources.findIndex((resource) => resource.rid === doc.rid);
			if (resourceIndex >= 0) resources.splice(resourceIndex, 1);
			await saveDocuments();
			saveDocuments();
			return json({});
		}

		if (method === "PUT" || method === "PATCH") {
			const payload = (await body()) ?? {};
			doc.name = payload.name ?? doc.name;
			doc.description = payload.description ?? doc.description;
			doc.visibility = parseVisibility(
				payload.documentVisibility ?? payload.visibility ?? doc.visibility,
			);
			const nextBody =
				payload.pages || payload.routes || payload.queries || payload.partials || payload.model;
			if (nextBody) {
				doc.body = {
					...emptyDocumentBody(),
					pages: payload.pages ?? doc.body.pages ?? {},
					routes: payload.routes ?? doc.body.routes ?? {},
					queries: payload.queries ?? doc.body.queries ?? {},
					partials: payload.partials ?? doc.body.partials ?? {},
					model: {
						...emptyDocumentBody().model,
						...doc.body.model,
						...(payload.model ?? {}),
					},
				};
				doc.latestVersion += 1;
			}
			doc.updatedAt = now();
			upsertResource(doc);
			await saveDocuments();
			return json(documentBody(doc), { headers: documentHeaders(doc) });
		}

		return json(documentBody(doc), { headers: documentHeaders(doc) });
	},
};

export const slateStatic: Service = {
	name: "slate-static",
	prefix: "/slate",
	handle: async ({ path }) => {
		if (path === "/slate/api/scripts/app.js")
			return new Response("window.__fossantirSlateAppScriptLoaded = true;\n", {
				headers: { "content-type": "application/javascript; charset=utf-8" },
			});
		if (path === "/slate/react-15-6-2.min.js" || path === "/slate/react-dom-15-6-2.min.js")
			return new Response("", {
				headers: { "content-type": "application/javascript; charset=utf-8" },
			});
		if (path === "/slate/require.js")
			return new Response(
				"window.require = window.require || function(){ return {}; };\nwindow.define = window.define || function(){};\n",
				{
					headers: { "content-type": "application/javascript; charset=utf-8" },
				},
			);
		if (path === "/slate/functionRunner.html" || path === "/slate/sandbox.html")
			return new Response("<!doctype html><html><body></body></html>", {
				headers: { "content-type": "text/html; charset=utf-8" },
			});
	},
};

export default svc;
