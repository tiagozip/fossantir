import { kvGet, kvSet, pg, transaction } from "../db";
import { buildManifest } from "../lib/marketplace-package";
import { objectSetViewModuleRid } from "../lib/object-view-module";
import { currentUser } from "../lib/current-user";
import { flush, me, resources } from "../lib/store";
import { json, type Service } from "../router";
import { functionVersionsOf } from "./function-registry";

const PREFIX = "/carbon-server/api";
const VERSION = "0.0.1";

type Module = {
	rid: string;
	title: string;
	createdAt: string;
	updatedAt: string;
	version: string;
	published: boolean;
	definition?: Record<string, unknown>;
	metadata?: Record<string, unknown>;
	publishedVersion?: string;
	versions?: Map<string, Record<string, unknown>>;
	sources?: Map<string, Source>;
	branches?: Map<string, Module>;
	branchRid?: string;
	baseVersion?: string;
};

type Source = {
	definition: Record<string, unknown>;
	metadata: Record<string, unknown>;
};

const startedAt = new Date().toISOString();
const modules = new Map<string, Module>([
	[
		objectSetViewModuleRid,
		{
			rid: objectSetViewModuleRid,
			title: "Object set view",
			createdAt: startedAt,
			updatedAt: startedAt,
			version: VERSION,
			published: true,
		},
	],
]);

type ModuleRow = { rid: string; data: Omit<Module, "versions"> };

const stored =
	(await pg`select rid, data from workshop_modules`) as ModuleRow[];
for (const row of stored)
	modules.set(row.rid, { ...row.data, versions: new Map() });
for (const row of (await pg`select rid, version, snapshot from workshop_module_versions order by seq`) as Array<{
	rid: string;
	version: string;
	snapshot: Record<string, unknown>;
}>) {
	const m = modules.get(row.rid);
	if (!m) continue;
	m.versions ??= new Map();
	m.versions.set(row.version, row.snapshot);
}
for (const row of (await pg`select rid, data from workshop_module_branches`) as Array<{
	rid: string;
	data: Omit<Module, "versions"> & { branchRid: string; versions: [string, Record<string, unknown>][] };
}>) {
	const m = modules.get(row.rid);
	if (!m) continue;
	m.branches ??= new Map();
	m.branches.set(row.data.branchRid, { ...row.data, versions: new Map(row.data.versions) });
}

const persistModule = (m: Module) => {
	const data = {
		...m,
		versions: undefined,
		sources: undefined,
		branches: undefined,
	};
	return pg`insert into workshop_modules (rid, data) values (${m.rid}, ${data as object})
		on conflict (rid) do update set data = excluded.data`;
};

const persistVersion = (m: Module, version: string) =>
	pg`insert into workshop_module_versions (rid, version, snapshot) values (${m.rid}, ${version}, ${m.versions?.get(version) as object})
		on conflict (rid, version) do update set snapshot = excluded.snapshot`;

const persistLine = async (line: Module, version: string) => {
	if (!line.branchRid) {
		await persistModule(line);
		await persistVersion(line, version);
		return;
	}
	const data = { ...line, versions: [...(line.versions ?? [])], sources: undefined };
	await pg`insert into workshop_module_branches (rid, branch_rid, data) values (${line.rid}, ${line.branchRid}, ${data as object})
		on conflict (rid, branch_rid) do update set data = excluded.data`;
};

const sync = () => {
	for (const r of resources) {
		if ((r.type as string) !== "module" || modules.has(r.rid)) continue;
		modules.set(r.rid, {
			rid: r.rid,
			title: r.name,
			createdAt: r.createdAt,
			updatedAt: r.updatedAt,
			version: VERSION,
			published: true,
		});
	}
};

export const workshopModules = () => {
	sync();
	return [...modules.values()];
};

const notFound = (moduleRid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Default:NotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { moduleRid },
		},
		{ status: 404 },
	);

const branchedMetadata = (m: Module) =>
	m.branchRid
		? {
				branchedModuleMetadata: {
					branchRid: m.branchRid,
					latestRebaseWithMain: m.baseVersion,
				},
			}
		: {};

const metadataFor = (m: Module) => ({
	...m.metadata,
	branchedModuleMetadata: undefined,
	...branchedMetadata(m),
	version: m.version,
	title: m.metadata?.title ?? { type: "static", static: m.title },
	tabTitle: m.title,
	icon: m.metadata?.icon ?? { type: "applicationIcon", applicationIcon: {} },
	versionDescription: m.metadata?.versionDescription ?? { body: "" },
	createdBy: me.id,
	createdAt: m.createdAt,
	updatedBy: me.id,
	updatedAt: m.updatedAt,
	published: m.published,
	ontologyEntitiesUsed: m.metadata?.ontologyEntitiesUsed ?? {
		objectTypes: {},
		linkTypes: [],
		actionTypes: [],
		functions: [],
		workshops: [],
		notepads: [],
		quiverDashboards: [],
	},
	versionRequirements: m.metadata?.versionRequirements ?? {
		widgetVersions: {},
		widgetConfigTypes: {},
	},
});

const emptyRow = () => ({
	height: { type: "flex", flex: { flex: 1 } },
	content: {
		body: {
			id: crypto.randomUUID(),
			displayName: "Section",
			atom: { type: "empty", empty: {} },
		},
	},
});

const flexWidget = (id: string, length: "auto" | "flex") => ({
	childId: `${id}.child`,
	styles: {},
	length:
		length === "flex"
			? { type: "flex", flex: { flex: 1 } }
			: { type: "auto", auto: {} },
	component: {
		type: "singleAtom",
		singleAtom: {
			component: { type: "widget", widget: { id } },
			layoutSettings: { margins: { top: 0, right: 0, bottom: 0, left: 0 } },
		},
	},
});

const definitionFor = (m: Module) => {
	if (m.rid === objectSetViewModuleRid) {
		m.definition ??= {
			widgets: {
				w1: {
					widgetType: "oa-object-title",
					config: {
						object: { type: "variable", variable: { variableId: "var_obj" } },
					},
				},
				w2: {
					widgetType: "oa-property-list",
					config: {
						object: { type: "variable", variable: { variableId: "var_obj" } },
						properties: { type: "all", all: {} },
					},
				},
			},
			variableDefinitions: {
				var_obj: {
					type: "object",
					object: {},
					promoted: { externalId: "object" },
				},
			},
			derivedProperties: {},
			layout: {
				baseLayer: {
					id: `${m.rid}.base`,
					displayName: "Main",
					layoutDefinition: {
						type: "flexV1",
						flexV1: {
							direction: "COLUMN",
							children: [flexWidget("w1", "auto"), flexWidget("w2", "flex")],
							scrollable: true,
						},
					},
				},
				layers: [],
				pages: [],
			},
			routeDefinition: { routeParams: [] },
			configuration: {
				alwaysShowActionChanges: false,
				scenarioMode: "COMMIT_DIRECTLY",
				targetDeviceTypes: [],
				hideScenarios: true,
			},
			templatedValues: {},
		};
		return m.definition;
	}

	m.definition ??= {
		widgets: {},
		variableDefinitions: {},
		derivedProperties: {},
		layout: {
			baseLayer: {
				id: `${m.rid}.base`,
				displayName: "Main",
				layoutDefinition: {
					type: "rowV1",
					rowV1: { rows: [emptyRow()] },
				},
			},
			layers: [],
			pages: [],
		},
		routeDefinition: { routeParams: [] },
		configuration: {
			alwaysShowActionChanges: false,
			scenarioMode: "COMMIT_DIRECTLY",
			targetDeviceTypes: [],
			hideScenarios: true,
		},
		templatedValues: {},
	};
	return m.definition;
};

const rawDefinition = (definition: Record<string, unknown>) => ({
	...definition,
	widgets: Object.fromEntries(Object.entries((definition.widgets ?? {}) as Record<string, { config?: { type?: string; noChange?: { config: unknown } } }>).map(([id, widget]) => [id, {
		...widget,
		config: widget.config?.type === "noChange" ? widget.config.noChange?.config : widget.config,
	}])),
});

const clientDefinition = (definition: Record<string, unknown>) => ({
	...definition,
	routeDefinition: definition.routeDefinition ?? { routeParams: [] },
	widgets: Object.fromEntries(
		Object.entries(
			(definition.widgets ?? {}) as Record<string, { config: unknown }>,
		).map(([id, widget]) => [
			id,
			{
				...widget,
				config: { type: "noChange", noChange: { config: widget.config } },
			},
		]),
	),
});

const moduleFor = (m: Module) => ({
	rid: m.rid,
	metadata: metadataFor(m),
	definition: clientDefinition(definitionFor(m)),
	publishedVersion: m.publishedVersion,
});

const drafts = new Map<string, Record<string, unknown>>();
for (const row of (await pg`select rid, draft from workshop_module_drafts`) as Array<{
	rid: string;
	draft: Record<string, unknown>;
}>)
	drafts.set(row.rid, row.draft);

const persistDraft = (rid: string) => {
	const draft = drafts.get(rid);
	if (!draft) return pg`delete from workshop_module_drafts where rid = ${rid}`;
	return pg`insert into workshop_module_drafts (rid, draft) values (${rid}, ${draft as object})
		on conflict (rid) do update set draft = excluded.draft`;
};

const discardDraft = async (key: string) => {
	drafts.delete(key);
	await persistDraft(key);
};

const draftKey = (rid: string, branchRid?: string) =>
	`${rid}|${branchRid ?? ""}`;

const lookup = (rid: string) => {
	sync();
	return modules.get(rid);
};

type BranchIdentifier = { type?: string; rid?: string } | null | undefined;

const branchRidOf = (branch: BranchIdentifier) =>
	branch?.type === "rid" && typeof branch.rid === "string"
		? branch.rid
		: undefined;

const lineOf = (m: Module, branchRid?: string) =>
	(branchRid ? m.branches?.get(branchRid) : undefined) ?? m;

const STATES = "workshop-module-state";

const savedStatesOf = (moduleRid: string) =>
	pg`select key, value from kv where namespace = ${STATES} and value->'moduleState'->>'moduleRid' = ${moduleRid}
		order by updated_at` as Promise<Array<{ key: string; value: Record<string, unknown> }>>;

const branchNotFound = (branchRid: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Workshop:BranchNotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { branchRid },
		},
		{ status: 404 },
	);

const conflict = (errorName: string, parameters: Record<string, unknown>) =>
	json(
		{
			errorCode: "CONFLICT",
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters,
		},
		{ status: 409 },
	);

const invalid = (errorName: string) =>
	json(
		{
			errorCode: "INVALID_ARGUMENT",
			errorName,
			errorInstanceId: crypto.randomUUID(),
			parameters: {},
		},
		{ status: 400 },
	);

const titledMetadata = (line: Module) => ({ title: { type: "static", static: line.title }, ...line.metadata });

const sourceAt = (line: Module, version: string): Source | undefined => {
	const source = line.sources?.get(version);
	if (source) return source;
	if (version === line.version) return { definition: definitionFor(line), metadata: titledMetadata(line) };
	const snapshot = line.versions?.get(version);
	if (!snapshot?.definition || !snapshot.metadata) return undefined;
	return { definition: rawDefinition(snapshot.definition as Record<string, unknown>), metadata: snapshot.metadata as Record<string, unknown> };
};

const hasVersion = (line: Module, version: string) =>
	line.versions?.has(version) || version === line.version;

const syncResource = (m: Module) => {
	const resource = resources.find((r) => r.rid === m.rid);
	if (!resource) return;
	resource.name = m.title;
	resource.updatedAt = m.updatedAt;
};

const commit = (
	line: Module,
	definition: Record<string, unknown>,
	metadata: Record<string, unknown>,
) => {
	line.versions ??= new Map([[line.version, structuredClone(moduleFor(line))]]);
	line.sources ??= new Map();
	if (!line.sources.has(line.version))
		line.sources.set(line.version, {
			definition: structuredClone(definitionFor(line)),
			metadata: structuredClone(titledMetadata(line)),
		});
	line.version = `0.0.${line.versions.size + 1}`;
	line.definition = structuredClone(definition);
	line.metadata = structuredClone(metadata);
	line.updatedAt = new Date().toISOString();
	const title = metadata.title as
		| { type?: string; static?: string }
		| string
		| undefined;
	if (typeof title === "string") line.title = title;
	if (typeof title === "object" && title?.type === "static" && title.static)
		line.title = title.static;
	line.versions.set(line.version, structuredClone(moduleFor(line)));
	line.sources.set(line.version, {
		definition: structuredClone(definition),
		metadata: structuredClone(metadata),
	});
	if (!line.branchRid) syncResource(line);
	return line.version;
};

const branchFor = (m: Module, branchRid: string) => {
	const existing = m.branches?.get(branchRid);
	if (existing) return existing;
	const branch: Module = {
		rid: m.rid,
		title: m.title,
		createdAt: new Date().toISOString(),
		updatedAt: m.updatedAt,
		version: m.version,
		published: false,
		definition: structuredClone(definitionFor(m)),
		metadata: structuredClone(m.metadata ?? {}),
		versions: new Map(
			[...(m.versions ?? [[m.version, moduleFor(m)]])].map(([k, v]) => [
				k,
				structuredClone(v),
			]),
		),
		sources: new Map(
			[...(m.sources ?? [])].map(([k, v]) => [k, structuredClone(v)]),
		),
		branchRid,
		baseVersion: m.version,
	};
	m.branches ??= new Map();
	m.branches.set(branchRid, branch);
	return branch;
};

const createModule = (
	title: string,
	parent: string | null,
	definition?: Record<string, unknown>,
	metadata?: Record<string, unknown>,
) => {
	const stamp = new Date().toISOString();
	const rid = `ri.workshop.main.module.${crypto.randomUUID()}`;
	const m: Module = {
		rid,
		title,
		createdAt: stamp,
		updatedAt: stamp,
		version: VERSION,
		published: false,
		definition: definition && structuredClone(definition),
		metadata: metadata && structuredClone(metadata),
	};
	m.versions = new Map([[m.version, structuredClone(moduleFor(m))]]);
	modules.set(rid, m);
	resources.push({
		rid,
		name: m.title,
		type: "module" as never,
		parent,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
	});
	return m;
};

export const branchRidsOf = (rid: string) => [
	...(modules.get(rid)?.branches?.keys() ?? []),
];

const activeEditors = new Map<string, Map<string, number>>();
const EDITOR_TTL_MS = 90_000;

const touchEditor = (rid: string, branchRid: string | undefined, id: string) => {
	const key = draftKey(rid, branchRid);
	const seen = activeEditors.get(key) ?? new Map<string, number>();
	seen.set(id, Date.now());
	activeEditors.set(key, seen);
};

const editorsOf = (rid: string, branchRid?: string) => {
	const seen = activeEditors.get(draftKey(rid, branchRid));
	if (!seen) return [];
	const cutoff = Date.now() - EDITOR_TTL_MS;
	for (const [id, at] of seen) if (at < cutoff) seen.delete(id);
	return [...seen.keys()];
};

const walk = (node: unknown, visit: (n: Record<string, unknown>) => void) => {
	if (Array.isArray(node)) {
		for (const item of node) walk(item, visit);
		return;
	}
	if (!node || typeof node !== "object") return;
	visit(node as Record<string, unknown>);
	for (const value of Object.values(node)) walk(value, visit);
};

const kioskScopes = (m: Module, version: string) => {
	const used = (sourceAt(lineOf(m), version)?.metadata.ontologyEntitiesUsed ??
		{}) as Record<string, unknown>;
	const objectTypes = used.objectTypes;
	const objectTypeIds = Array.isArray(objectTypes)
		? objectTypes.map((t) => (t as { objectTypeId?: string }).objectTypeId)
		: Object.entries((objectTypes ?? {}) as Record<string, unknown>).map(
				([key, value]) =>
					(value as { objectTypeId?: string } | undefined)?.objectTypeId ??
					key.replace(/^ri\.ontology\.main\.object-type\./, ""),
			);
	const ids = (list: unknown, field: string) =>
		(Array.isArray(list) ? list : [])
			.map((item) =>
				typeof item === "string"
					? item
					: (item as Record<string, string> | undefined)?.[field],
			)
			.filter((id): id is string => typeof id === "string");
	const unique = (list: string[]) => [...new Set(list)];
	const embedded = unique(
		["workshops", "notepads", "quiverDashboards"].flatMap((key) =>
			ids(used[key], "rid"),
		),
	);
	return {
		objectTypeScopes: unique(
			objectTypeIds.filter((id): id is string => typeof id === "string"),
		).map((objectTypeId) => ({ objectTypeId })),
		linkTypeScopes: unique(ids(used.linkTypes, "linkTypeId")).map(
			(linkTypeId) => ({ linkTypeId }),
		),
		functionScopes: unique(ids(used.functions, "functionRid")).map(
			(functionRid) => ({ functionRid }),
		),
		functionTypeScopes: [],
		embeddedApplicationScopes: embedded.map((rid) => ({
			compassResourceReference: { rid },
		})),
	};
};

type KioskSession = {
	moduleRid: string;
	version: string;
	userId: string;
	sessionName: string;
	active: boolean;
	token?: unknown;
};

const kioskSessions = new Map<string, KioskSession>();

export const kioskSessionHistory = (moduleRid?: string) =>
	[...kioskSessions.entries()]
		.filter(
			([, session]) =>
				(!moduleRid || session.moduleRid === moduleRid) &&
				(currentUser().isAdmin || session.userId === me.id),
		)
		.map(([kioskModeSessionId, { moduleRid, version, userId, sessionName, active }]) => ({ kioskModeSessionId, moduleRid, version, userId, sessionName, active }));

const functionUses = (source: Source) => {
	const uses = new Map<string, Set<string>>();
	walk(source, (n) => {
		if (typeof n.functionRid !== "string") return;
		if (typeof n.functionVersion !== "string") return;
		const set = uses.get(n.functionRid) ?? new Set<string>();
		set.add(n.functionVersion);
		uses.set(n.functionRid, set);
	});
	return uses;
};

type UpdateStrategy =
	| { type: "latestVersion" }
	| { type: "targetVersion"; targetVersion: string };

const targetFunctionVersion = (rid: string, strategy: UpdateStrategy) => {
	const versions = functionVersionsOf(rid);
	if (!versions?.length) return undefined;
	if (strategy.type === "latestVersion") return versions[0];
	return versions.includes(strategy.targetVersion)
		? strategy.targetVersion
		: undefined;
};

type BulkRequest = {
	moduleRids?: string[];
	allowPartialUpdates?: boolean;
	functionUpdateStrategies?: Record<string, UpdateStrategy>;
	customWidgetUpdateStrategies?: Record<string, UpdateStrategy>;
	branch?: BranchIdentifier;
};

const bulkUpdate = async (req: BulkRequest, write: boolean) => {
	const strategies = req.functionUpdateStrategies ?? {};
	const branchRid = branchRidOf(req.branch);
	const moduleEntities: Record<string, unknown> = {};
	const bulkFunctionUpdateMap: Record<
		string,
		{ versionUpdateResponseMap: Record<string, string> }
	> = {};
	const pending: Array<{ m: Module; source: Source; changed: boolean }> = [];
	const failed = (reason: string) => ({ type: "failure", failure: reason });

	for (const rid of req.moduleRids ?? []) {
		const m = lookup(rid);
		if (!m) {
			moduleEntities[rid] = failed("MODULE_NOT_FOUND");
			continue;
		}
		const line = lineOf(m, branchRid);
		const source = structuredClone(sourceAt(line, line.version)) as Source;
		let changed = false;
		for (const [fnRid, strategy] of Object.entries(strategies)) {
			const used = functionUses(source).get(fnRid);
			if (!used) continue;
			const target = targetFunctionVersion(fnRid, strategy);
			bulkFunctionUpdateMap[fnRid] ??= { versionUpdateResponseMap: {} };
			const responses = bulkFunctionUpdateMap[fnRid].versionUpdateResponseMap;
			for (const version of used) {
				if (target === undefined) {
					responses[version] = "FAILED_TARGET_FUNCTION_VERSION_NOT_FOUND";
					continue;
				}
				if (version === target) {
					responses[version] ??= "UNCHANGED_SAME_FUNCTION_VERSION";
					continue;
				}
				responses[version] = "SUCCESS_UPDATED";
				changed = true;
				walk(source, (n) => {
					if (n.functionRid === fnRid && n.functionVersion === version)
						n.functionVersion = target;
				});
			}
		}
		pending.push({ m, source, changed });
	}

	const blocked = Object.values(bulkFunctionUpdateMap).some((entry) =>
		Object.values(entry.versionUpdateResponseMap).some((s) =>
			s.startsWith("FAILED"),
		),
	);
	const hold = !req.allowPartialUpdates && blocked;
	for (const { m, source, changed } of pending) {
		const line = lineOf(m, branchRid);
		if (!changed) {
			moduleEntities[m.rid] = {
				type: "success",
				success: { moduleVersion: line.version },
			};
			continue;
		}
		if (hold) {
			moduleEntities[m.rid] = failed("MODULE_FAILED_TO_UPDATE");
			continue;
		}
		if (!write) {
			moduleEntities[m.rid] = {
				type: "success",
				success: { moduleVersion: line.version },
			};
			continue;
		}
		const target = branchRid ? branchFor(m, branchRid) : m;
		const version = commit(target, source.definition, source.metadata);
		await persistLine(target, version);
		await discardDraft(draftKey(m.rid, branchRid));
		moduleEntities[m.rid] = { type: "success", success: { moduleVersion: version } };
	}
	return {
		moduleEntities,
		bulkFunctionUpdateMap,
		bulkCustomWidgetUpdateMap: {},
	};
};

const svc: Service = {
	name: "workshop",
	prefix: PREFIX,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(PREFIX.length);

		if (["/modules", "/modules/v2", "/modules/templates", "/modules/v2/templates"].includes(rest) && method === "POST") {
			const req = (await body()) as {
				parentFolderRid?: string;
				defaultName?: string;
				initialization?: {
					fromDefinitionV2?: {
						definition: Record<string, unknown>;
						metadata: Record<string, unknown>;
					};
				};
			};
			const initial = req.initialization?.fromDefinitionV2 ?? (req.initialization as { fromDefinition?: { definition: Record<string, unknown>; metadata: Record<string, unknown> } })?.fromDefinition;
			const m = createModule(
				req?.defaultName ?? "Untitled module",
				req?.parentFolderRid ?? null,
				initial?.definition && rawDefinition(initial.definition),
				initial?.metadata,
			);
			await persistModule(m);
			await persistVersion(m, m.version);
			await flush();
			return json({ module: moduleFor(m), context: {} });
		}

		if (rest === "/modules/installation-configuration" && method === "POST") {
			const request = (await body()) as Record<string, unknown>;
			const moduleRid = request.moduleRid as string | undefined;
			const module = moduleRid ? lookup(moduleRid) : undefined;
			const definition = (request.definition ?? request.moduleDefinition ?? module?.definition) as Record<string, unknown> | undefined;
			const widgets = definition?.widgets as Record<string, unknown> | undefined;
			const widgetVersions = ((request.metadata as { versionRequirements?: { widgetVersions?: Record<string, unknown> } } | undefined)?.versionRequirements?.widgetVersions);
			const warnings = widgets && widgetVersions
				? Object.values(widgets).flatMap((widget) => (widget as { widgetType?: string }).widgetType && !((widget as { widgetType: string }).widgetType in widgetVersions) ? [{ widgetType: (widget as { widgetType: string }).widgetType, reason: "VERSION_REQUIREMENT_MISSING" }] : [])
				: [];
			return json({ resolvedInstallationConfiguration: {
				errors: moduleRid && !module && !definition ? [{ moduleRid, reason: "MODULE_NOT_FOUND" }] : [],
				warnings,
				...(module ? { moduleRid, version: module.publishedVersion ?? module.version } : {}),
				configuration: request.installationConfiguration ?? {},
			} });
		}

		if (
			(rest === "/modules/v2/metadata" || rest === "/modules/metadata") &&
			method === "POST"
		) {
			sync();
			const req = (await body()) as {
				requests?: Array<{
					moduleRid?: string;
					moduleVersion?: unknown;
					branch?: BranchIdentifier;
				}>;
			};
			const responses = (req?.requests ?? []).flatMap((r) => {
				const m = r.moduleRid ? modules.get(r.moduleRid) : undefined;
				if (!m) return [];
				const branchRid = branchRidOf(r.branch);
				if (branchRid && !m.branches?.has(branchRid)) return [];
				const line = lineOf(m, branchRid);
				const wanted = r.moduleVersion as
					| { type?: string; specificVersion?: string }
					| undefined;
				const snapshot =
					wanted?.type === "specificVersion" && wanted.specificVersion
						? line.versions?.get(wanted.specificVersion)
						: undefined;
				if (wanted?.type === "specificVersion" && !snapshot) {
					if (wanted.specificVersion !== line.version) return [];
				}
				return [
					{
						moduleRid: m.rid,
						moduleVersionRequested: r.moduleVersion,
						metadata:
							(snapshot?.metadata as Record<string, unknown> | undefined) ??
							metadataFor(line),
					},
				];
			});
			return json({ responses });
		}

		if (rest === "/modules/state" && method === "PUT") {
			const request = await body();
			if (typeof request?.moduleState?.moduleRid !== "string" || !lookup(request.moduleState.moduleRid)) return notFound(request?.moduleState?.moduleRid ?? "");
			const rid = `ri.workshop.main.module-state.${crypto.randomUUID()}`;
			const state = { ...request, workshopModuleState: request.moduleState, moduleStateRid: rid };
			await kvSet(STATES, rid, state);
			const stamp = new Date().toISOString();
			resources.push({ rid, name: request.defaultName ?? "Saved module state", type: "module-state" as never, parent: request.parentFolderRid ?? null, createdBy: me.id, createdAt: stamp, updatedAt: stamp });
			await flush();
			return json(state);
		}
		const stateMetadata = rest.match(/^\/modules\/state\/metadata\/([^/]+)$/);
		if (stateMetadata && method === "GET") {
			const rid = stateMetadata[1];
			if (!lookup(rid)) return notFound(rid);
			return json({ states: (await savedStatesOf(rid)).map((row) => row.value) });
		}
		const stateRecord = rest.match(/^\/modules\/state\/([^/]+)$/);
		if (stateRecord && (method === "GET" || method === "PUT")) {
			const rid = stateRecord[1];
			const existing = await kvGet<Record<string, unknown>>(STATES, rid);
			if (!existing) return notFound(rid);
			if (method === "GET") return json(existing);
			const request = await body();
			const previous = existing.moduleState as { moduleRid: string };
			if (request.moduleState && request.moduleState.moduleRid !== previous.moduleRid)
				return invalid("Default:InvalidArgument");
			const updated = { ...existing, ...request, moduleState: request.moduleState ?? existing.moduleState, workshopModuleState: request.moduleState ?? existing.workshopModuleState, moduleStateRid: rid };
			await kvSet(STATES, rid, updated);
			return json(updated);
		}

		const description = rest.match(/^\/modules\/([^/]+)\/version-description\/([^/]+)$/);
		if (description && method === "PUT") {
			const m = lookup(description[1]);
			if (!m) return notFound(description[1]);
			const version = description[2];
			const request = await body();
			const branchRid = branchRidOf(request.branch);
			if (branchRid && !m.branches?.has(branchRid)) return branchNotFound(branchRid);
			const line = lineOf(m, branchRid);
			const snapshot = line.versions?.get(version);
			if (!snapshot) return notFound(m.rid);
			const versionDescription = request.versionDescription ?? request.description ?? request;
			snapshot.metadata = { ...(snapshot.metadata as object), versionDescription };
			const source = line.sources?.get(version);
			if (source) source.metadata = { ...source.metadata, versionDescription };
			if (version === line.version) line.metadata = { ...line.metadata, versionDescription };
			await persistLine(line, version);
			return json({});
		}

		const deletion = rest.match(/^\/modules\/delete-object-view-managed-module\/([^/]+)$/);
		if (deletion && method === "POST") {
			const m = lookup(deletion[1]);
			if (!m) return notFound(deletion[1]);
			if (m.rid === objectSetViewModuleRid) return invalid("Default:InvalidArgument");
			const removed = new Set([m.rid, ...(await savedStatesOf(m.rid)).map((row) => row.key)]);
			const draftKeys = [...drafts.keys()].filter((key) => key.startsWith(draftKey(m.rid)));
			await transaction(async () => {
				for (const rid of removed) {
					await pg`delete from kv where namespace = ${STATES} and key = ${rid}`;
					await pg`delete from resources where rid = ${rid}`;
				}
				for (const key of draftKeys) await pg`delete from workshop_module_drafts where rid = ${key}`;
				await pg`delete from workshop_module_branches where rid = ${m.rid}`;
				await pg`delete from workshop_module_versions where rid = ${m.rid}`;
				await pg`delete from workshop_modules where rid = ${m.rid}`;
			});
			modules.delete(m.rid);
			for (const key of draftKeys) drafts.delete(key);
			for (let index = resources.length - 1; index >= 0; index--)
				if (removed.has(resources[index].rid)) resources.splice(index, 1);
			return json({});
		}

		const move = rest.match(/^\/modules\/move\/([^/]+)$/);
		if (move && method === "POST") {
			const m = lookup(move[1]);
			if (!m) return notFound(move[1]);
			const request = await body();
			const parent = request.destinationFolderRid ?? request.parentFolderRid;
			const folder = resources.find((r) => r.rid === parent && (r.type === "compass-folder" || r.type === "compass-project"));
			if (!folder) return notFound(parent ?? "");
			const resource = resources.find((r) => r.rid === m.rid);
			if (!resource) return notFound(m.rid);
			resource.parent = folder.rid;
			resource.updatedAt = new Date().toISOString();
			await flush();
			return json({ moduleRid: m.rid, parentFolderRid: folder.rid });
		}
		const legacyRevert = rest.match(/^\/modules\/revert\/([^/]+)$/);
		if (legacyRevert && method === "POST") {
			const m = lookup(legacyRevert[1]);
			if (!m) return notFound(legacyRevert[1]);
			const request = await body();
			const version = request.version ?? request.moduleVersion;
			const snapshot = m.versions?.get(version);
			if (!snapshot) return notFound(m.rid);
			const definition = rawDefinition(snapshot.definition as Record<string, unknown>);
			const metadata = snapshot.metadata as Record<string, unknown>;
			const next = commit(m, definition, metadata);
			await persistLine(m, next);
			await discardDraft(draftKey(m.rid));
			return json({ module: moduleFor(m), context: {}, moduleVersion: next });
		}

		const marketplace = rest.match(/^\/modules\/marketplace\/create\/([^/]+)$/);
		if (marketplace && method === "POST") {
			const m = lookup(marketplace[1]);
			if (!m) return notFound(marketplace[1]);
			const request = await body();
			const version = request.version ?? m.publishedVersion ?? m.version;
			const source = sourceAt(m, version);
			if (!source) return notFound(m.rid);
			const result = buildManifest([{ rid: m.rid, kind: "workshopModule", name: m.title, definition: source.definition, metadata: source.metadata }], [m.rid]);
			if (!result.ok) return invalid("Default:InvalidArgument");
			const block = result.manifest.blocks[0];
			await kvSet("workshop-marketplace-blocks", block.id, { moduleRid: m.rid, version, manifest: result.manifest });
			return json({ blockRid: block.id, block, manifest: result.manifest });
		}

		const update = rest.match(/^\/modules\/(?:v[234]\/|templates\/v[34]\/)?([^/]+)$/);
		if (update && method === "PUT") {
			const m = lookup(update[1]);
			if (!m) return notFound(update[1]);
			const req = (await body()) as {
				definition?: Record<string, unknown>;
				metadata?: Record<string, unknown>;
				moduleDefinition?: Record<string, unknown>;
				moduleMetadata?: Record<string, unknown>;
				expectedVersion?: string;
				branch?: BranchIdentifier;
			};
			const definition = req.definition ?? req.moduleDefinition;
			const metadata = req.metadata ?? req.moduleMetadata;
			if (!definition || !metadata)
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "Default:InvalidArgument",
					},
					{ status: 400 },
				);
			const branchRid = branchRidOf(req.branch);
			const line = branchRid ? branchFor(m, branchRid) : m;
			if (req.expectedVersion && req.expectedVersion !== line.version)
				return json(
					{
						errorCode: "CONFLICT",
						errorName: "Default:Conflict",
					},
					{ status: 409 },
				);
			const version = commit(line, rawDefinition(definition), metadata);
			await persistLine(line, version);
			await discardDraft(draftKey(m.rid, branchRid));
			return json({ type: "success", success: { moduleVersion: version } });
		}

		const publish = rest.match(
			/^\/modules\/([^/]+)\/versions\/([^/]+)\/publish$/,
		);
		if (publish && method === "POST") {
			const m = lookup(publish[1]);
			if (!m) return notFound(publish[1]);
			if (!m.versions?.has(publish[2])) return notFound(publish[1]);
			m.publishedVersion = publish[2];
			m.published = true;
			await persistModule(m);
			return json({});
		}

		const v2 = rest.match(
			/^\/modules\/(?:v2\/)?(?:templates\/)?([^/]+)\/(versions-latest|versions-published|versions-published-or-latest|metadata|versions\/[^/]+)$/,
		);
		if (v2) {
			const m = lookup(v2[1]);
			if (!m) return notFound(v2[1]);
			const req = (method === "POST" ? await body() : {}) as {
				branch?: BranchIdentifier;
				pageSize?: number;
				pageToken?: string;
			};
			const branchRid = branchRidOf(req?.branch);
			if (branchRid && !m.branches?.has(branchRid))
				return branchNotFound(branchRid);
			const line = lineOf(m, branchRid);
			if (v2[2] === "metadata") {
				const offset = Number(req?.pageToken ?? 0);
				const size = req?.pageSize;
				if (
					!Number.isSafeInteger(offset) || offset < 0 ||
					(size !== undefined && (!Number.isSafeInteger(size) || size < 1))
				) return invalid("Default:InvalidArgument");
				const versions = [...(line.versions?.values() ?? [moduleFor(line)])].reverse();
				const end = size === undefined ? versions.length : offset + size;
				return json({
					results: versions.slice(offset, end).map((version) => version.metadata),
					...(end < versions.length ? { pageToken: String(end) } : {}),
				});
			}
			if (v2[2] === "versions-published" && !m.published) return notFound(m.rid);
			const version = v2[2].startsWith("versions/")
				? v2[2].slice("versions/".length)
				: v2[2] === "versions-latest"
					? line.version
					: (m.publishedVersion ?? line.version);
			const snapshot = line.versions?.get(version);
			if (!snapshot && version !== line.version) return notFound(m.rid);
			return json({
				module: {
					...(snapshot ?? moduleFor(line)),
					publishedVersion: m.publishedVersion,
				},
				context: {},
			});
		}

		const state = rest.match(
			/^\/modules\/([^/]+)\/(branches|routes\/[^/]+|scopes\/[^/]+)$/,
		);
		if (state && method === "GET") {
			const m = lookup(state[1]);
			if (!m) return notFound(state[1]);
			if (state[2] === "branches") return json([...(m.branches?.keys() ?? [])]);
			if (state[2].startsWith("routes/")) {
				const version = state[2].slice("routes/".length);
				if (version !== "latest" && version !== "published" && !hasVersion(m, version)) return notFound(m.rid);
				const selected = version === "latest" ? m.version : version === "published" ? (m.publishedVersion ?? m.version) : version;
				const source = sourceAt(m, selected);
				return json({ route: `/workspace/module/view/${encodeURIComponent(version)}/${encodeURIComponent(m.rid)}`, routeDefinition: source?.definition.routeDefinition ?? { routeParams: [] } });
			}
			const version = state[2].slice("scopes/".length);
			const line = hasVersion(m, version)
				? m
				: [...(m.branches?.values() ?? [])].find((b) =>
						hasVersion(b, version),
					);
			if (!line) return notFound(m.rid);
			return json({ kioskModeScopes: kioskScopes(line, version) });
		}

		const referenced = rest.match(
			/^\/modules\/([^/]+)\/ontologyEntities\/([^/]+)$/,
		);
		if (referenced && method === "POST") {
			const m = lookup(referenced[1]);
			if (!m) return notFound(referenced[1]);
			const req = (await body()) as
				| {
						ontologyEntitiesUsed?: Record<string, unknown>;
				  }
				| undefined;
			if (req?.ontologyEntitiesUsed)
				m.metadata = {
					...m.metadata,
					ontologyEntitiesUsed: structuredClone(req.ontologyEntitiesUsed),
				};
			if (req?.ontologyEntitiesUsed) await persistModule(m);
			const used = m.metadata?.ontologyEntitiesUsed as
				| { objectTypes?: Record<string, unknown> }
				| undefined;
			return json({ objectTypes: used?.objectTypes ?? {} });
		}

		const editors = rest.match(/^\/modules\/editors\/([^/]+)$/);
		if (editors && method === "POST") {
			const m = lookup(editors[1]);
			if (!m) return notFound(editors[1]);
			const req = (await body()) as { branch?: BranchIdentifier };
			const branchRid = branchRidOf(req?.branch);
			if (branchRid && !m.branches?.has(branchRid))
				return branchNotFound(branchRid);
			touchEditor(m.rid, branchRid, me.id);
			return json({
				latestModuleVersion: lineOf(m, branchRid).version,
				userIds: editorsOf(m.rid, branchRid),
				userIdsOnBranch: Object.fromEntries(
					[...(m.branches?.keys() ?? [])].map((rid) => [
						rid,
						editorsOf(m.rid, rid),
					]),
				),
			});
		}

		if (rest === "/modules/branch/deployed-modules" && method === "POST") {
			sync();
			const req = (await body()) as { branch?: BranchIdentifier } | undefined;
			const branchRid = branchRidOf(req?.branch);
			const deployed = [...modules.values()].filter(
				(m) =>
					m.publishedVersion !== undefined &&
					(!branchRid || m.branches?.has(branchRid)),
			);
			return json({
				modules: deployed.map((m) => ({
					moduleRid: m.rid,
					version: m.publishedVersion,
				})),
			});
		}

		const ridsOnBranch = rest.match(/^\/modules\/branch\/([^/]+)\/module-rids$/);
		if (ridsOnBranch && method === "GET") {
			sync();
			const branchRid = ridsOnBranch[1];
			return json({
				moduleRidsWithAccessLevels: [...modules.values()]
					.filter((m) => m.branches?.has(branchRid))
					.map((m) => ({ moduleRid: m.rid, accessLevel: ["VIEW", "EDIT"] })),
			});
		}

		const draft = rest.match(/^\/module-draft\/([^/]+)(?:\/(update|clear))?$/);
		if (draft) {
			const m = lookup(draft[1]);
			if (!m) return notFound(draft[1]);
			const req = (method === "GET" ? {} : await body()) as Record<
				string,
				unknown
			> & { branch?: BranchIdentifier };
			const branchRid = branchRidOf(req?.branch);
			if (branchRid && !m.branches?.has(branchRid))
				return branchNotFound(branchRid);
			const key = draftKey(m.rid, branchRid);
			if (!draft[2] && method === "POST") {
				const saved = drafts.get(key);
				return json({
					moduleDraft: saved
						? {
								...saved,
								definition: clientDefinition(
									saved.definition as Record<string, unknown>,
								),
							}
						: undefined,
				});
			}
			if (draft[2] === "clear" && method === "PUT") {
				await discardDraft(key);
				return json({});
			}
			if (draft[2] === "update" && method === "PUT") {
				const moduleDraft = {
					...req,
					savedAt: new Date().toISOString(),
					savedBy: me.id,
				};
				drafts.set(key, moduleDraft);
				await persistDraft(key);
				return json({
					moduleDraft: {
						...moduleDraft,
						definition: clientDefinition(
							req.definition as Record<string, unknown>,
						),
					},
				});
			}
		}

		const revert = rest.match(/^\/modules\/v2\/revert\/([^/]+)$/);
		if (revert && method === "POST") {
			const m = lookup(revert[1]);
			if (!m) return notFound(revert[1]);
			const req = (await body()) as {
				version?: string;
				targetBranch?: BranchIdentifier;
				sourceBranch?: BranchIdentifier;
			};
			const sourceRid = branchRidOf(req.sourceBranch);
			const targetRid = branchRidOf(req.targetBranch);
			if (sourceRid && !m.branches?.has(sourceRid))
				return branchNotFound(sourceRid);
			if (targetRid && !m.branches?.has(targetRid))
				return branchNotFound(targetRid);
			if (!req.version) return invalid("Default:InvalidArgument");
			const source = sourceAt(lineOf(m, sourceRid), req.version);
			if (!source || !lineOf(m, sourceRid).versions?.has(req.version))
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "Workshop:ModuleVersionDoesNotExist",
						errorInstanceId: crypto.randomUUID(),
						parameters: { moduleRid: m.rid, version: req.version },
					},
					{ status: 404 },
				);
			const target = lineOf(m, targetRid);
			const version = commit(target, source.definition, source.metadata);
			await persistLine(target, version);
			await discardDraft(draftKey(m.rid, targetRid));
			return json({ module: moduleFor(target), context: {} });
		}

		const duplicate = rest.match(/^\/modules\/(?:v2\/)?duplicate\/([^/]+)$/);
		if (duplicate && method === "POST") {
			const m = lookup(duplicate[1]);
			if (!m) return notFound(duplicate[1]);
			const req = (await body()) as {
				version?: string;
				destinationFolderRid?: string;
			};
			const version = req.version ?? m.version;
			const source = sourceAt(m, version);
			if (!source || !hasVersion(m, version))
				return json(
					{
						errorCode: "NOT_FOUND",
						errorName: "Workshop:ModuleVersionDoesNotExist",
						errorInstanceId: crypto.randomUUID(),
						parameters: { moduleRid: m.rid, version },
					},
					{ status: 404 },
				);
			const parent =
				req.destinationFolderRid ??
				resources.find((r) => r.rid === m.rid)?.parent ??
				null;
			const copy = createModule(
				`${m.title} (copy)`,
				parent,
				source.definition,
				{
					...structuredClone(source.metadata),
					title: { type: "static", static: `${m.title} (copy)` },
				},
			);
			await persistModule(copy);
			await persistVersion(copy, copy.version);
			return json({ module: moduleFor(copy), context: {} });
		}

		if (rest === "/modules/bulk-publish" && method === "POST") {
			const req = (await body()) as {
				modulePublishStrategies?: Record<
					string,
					{ type?: string; targetVersion?: string }
				>;
			};
			const modulePublishResponse: Record<string, string> = {};
			for (const [rid, strategy] of Object.entries(
				req?.modulePublishStrategies ?? {},
			)) {
				const m = lookup(rid);
				if (!m) {
					modulePublishResponse[rid] = "MODULE_NOT_FOUND";
					continue;
				}
				const version = strategy.targetVersion ?? m.version;
				if (!hasVersion(m, version)) {
					modulePublishResponse[rid] = "MODULE_VERSION_NOT_FOUND";
					continue;
				}
				if (m.publishedVersion === version) {
					modulePublishResponse[rid] = "UNCHANGED_SAME_MODULE_VERSION_PUBLISHED";
					continue;
				}
				m.publishedVersion = version;
				m.published = true;
				modulePublishResponse[rid] = "MODULE_SUCCESSFULLY_PUBLISHED";
			}
			for (const rid of Object.keys(modulePublishResponse)) {
				const module = lookup(rid);
				if (module && modulePublishResponse[rid] === "MODULE_SUCCESSFULLY_PUBLISHED") await persistModule(module);
			}
			return json({ modulePublishResponse });
		}

		if (
			(rest === "/modules/bulk-update" ||
				rest === "/modules/bulk-update-preview") &&
			method === "POST"
		) {
			const req = (await body()) as BulkRequest;
			return json(await bulkUpdate(req ?? {}, rest === "/modules/bulk-update"));
		}

		const removePublishing = rest.match(/^\/modules\/([^/]+)\/remove-publishing$/);
		if (removePublishing && method === "POST") {
			const m = lookup(removePublishing[1]);
			if (!m) return notFound(removePublishing[1]);
			m.publishedVersion = undefined;
			m.published = false;
			await persistModule(m);
			return json({});
		}

		const rebase = rest.match(/^\/modules\/([^/]+)\/rebase\/([^/]+)$/);
		if (rebase && method === "POST") {
			const m = lookup(rebase[1]);
			if (!m) return notFound(rebase[1]);
			const branchRid = rebase[2];
			const branch = m.branches?.get(branchRid);
			if (!branch) return branchNotFound(branchRid);
			const req = (await body()) as {
				definition?: Record<string, unknown>;
				metadata?: Record<string, unknown>;
				versionOnMain?: string;
			};
			if (!req.definition || !req.metadata)
				return invalid("Default:InvalidArgument");
			if (req.versionOnMain && req.versionOnMain !== m.version)
				return conflict("Default:Conflict", {
					moduleRid: m.rid,
				});
			const version = commit(branch, rawDefinition(req.definition), req.metadata);
			branch.baseVersion = m.version;
			await persistLine(branch, version);
			await discardDraft(draftKey(m.rid, branchRid));
			return json({ rebasedModuleVersion: version });
		}

		const merge = rest.match(/^\/modules\/([^/]+)\/merge\/([^/]+)$/);
		if (merge && method === "POST") {
			const m = lookup(merge[1]);
			if (!m) return notFound(merge[1]);
			const branchRid = merge[2];
			const branch = m.branches?.get(branchRid);
			if (!branch) return branchNotFound(branchRid);
			if (branch.baseVersion !== m.version)
				return conflict("Default:Conflict", {
					moduleRid: m.rid,
					branchRid,
				});
			const source = sourceAt(branch, branch.version);
			if (!source) return notFound(m.rid);
			const version = commit(m, source.definition, source.metadata);
			m.branches?.delete(branchRid);
			await persistLine(m, version);
			await pg`delete from workshop_module_branches where rid = ${m.rid} and branch_rid = ${branchRid}`;
			await discardDraft(draftKey(m.rid, branchRid));
			return json({ moduleVersion: version });
		}

		const grant = rest.match(/^\/modules\/([^/]+)\/session-grant\/([^/]+)$/);
		if (grant && method === "POST") {
			const m = lookup(grant[1]);
			if (!m) return notFound(grant[1]);
			const version = grant[2];
			if (!hasVersion(m, version)) return notFound(m.rid);
			const req = (await body()) as { sessionName?: string };
			const kioskModeSessionId = crypto.randomUUID();
			kioskSessions.set(kioskModeSessionId, {
				moduleRid: m.rid,
				version,
				userId: me.id,
				sessionName: req?.sessionName ?? "Kiosk session",
				active: true,
			});
			return json({
				sessionGrantId: crypto.randomUUID(),
				kioskModeSessionId,
			});
		}

		const kiosk = rest.match(
			/^\/modules\/([^/]+)\/(refresh-session|store-token)\/([^/]+)$/,
		);
		if (kiosk && method === "POST") {
			const session = kioskSessions.get(kiosk[3]);
			if (kiosk[2] === "refresh-session") {
				const m = lookup(kiosk[1]);
				const status = !m
					? "FAILED_MODULE_DELETED"
					: !session || session.moduleRid !== m.rid
						? "FAILED_MODULE_NOT_ALLOWED"
						: !session.active
							? "FAILED_SESSION_NO_LONGER_ACTIVE"
							: session.userId !== me.id
								? "FAILED_DIFFERENT_USER"
								: "SUCCESS_VALID_AND_REFRESHED";
				return json({ kioskRefreshResult: status });
			}
			if (!session || session.userId !== me.id) return json({}, { status: 404 });
			const m = lookup(kiosk[1]);
			if (!m || session.moduleRid !== m.rid) return json({}, { status: 404 });
			session.token = await body();
			return json({});
		}

		const revoke = rest.match(/^\/modules\/revoke-session\/([^/]+)$/);
		if (revoke && method === "POST") {
			const session = kioskSessions.get(revoke[1]);
			if (!session || (session.userId !== me.id && !currentUser().isAdmin))
				return json({}, { status: 404 });
			session.active = false;
			return json({});
		}

		return undefined;
	},
};

export default svc;
