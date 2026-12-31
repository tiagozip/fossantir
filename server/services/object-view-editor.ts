import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { authorize, READ, WRITE } from "../lib/access";
import { can } from "../lib/authz";
import { resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { configDiff, conflictFormat, isConfiguration, mergeConfig, type Configuration } from "../lib/object-view-conflict";
import { me, now, type Resource, resources } from "../lib/store";
import { objectTypes } from "./phonograph2-objects";
import { type Ctx, json, type Service } from "../router";

type Version = {
	configuration: Configuration;
	versionMetadata: { version: number; timestamp: string; userId: string };
	description?: string;
	parent?: number;
	publishMetadata?: {
		timestamp: string;
		publisherId: string;
		isRepublished: boolean;
	};
};
const getState = async () => (await kvGet<any>("object-view", "state")) ?? { histories: [], publishDefaults: [], modules: [] };
const setState = async (state: any) => kvSet("object-view", "state", state);

const prefix = "/hubble-server/api/object-views";
const configuredProfiles = [
	{
		groupId: "fossantir-analysts",
		name: "Fossantir analysts",
		groupName: "Fossantir analysts",
		displayName: "Fossantir analysts",
	},
];
const objectViewRid = (typeId: string | undefined) =>
	`ri.object-view.main.object-view.${typeId ?? "unknown"}`;
const branchOf = (request: Record<string, any>, url: URL) =>
	request?.branch?.rid ?? request?.branchRid ?? url.searchParams.get("branchRid") ?? "main";
const defaultConfiguration = (typeId: string | undefined): Version => {
	const initial: Version = {
		configuration: {
			tabs: [],
			panels: [],
			objectSetPanels: [],
			fullWidthView: false,
			hideActionMenu: false,
		},
		versionMetadata: { version: 0, timestamp: now(), userId: me.id },
	};
	if (!["orders", "customers"].includes(typeId ?? "")) return initial;
	const isCustomer = typeId === "customers";
	initial.configuration.tabs = [
		{
			id: "overview",
			metadata: {
				title: "Overview",
			},
			content: {
				type: "sectionList",
				sectionList: {
					sections: [
						{
							id: "linked-objects-graph",
							sectionType: "hubble-graph-plugin",
							configVersion: 0,
							config: {
								paths: [
									[
										{
											linkTypeId: "customer-orders",
											linkDirection: isCustomer ? "forward" : "reverse",
										},
									],
									[
										{
											linkTypeId: isCustomer
												? "customer-events"
												: "product-orders",
											linkDirection: isCustomer ? "forward" : "reverse",
										},
									],
								],
								colorings: [],
								edges: [],
								widgetHeight: 600,
							},
						},
					],
				},
			},
		},
	];
	initial.configuration.hubConfiguration = {
		groups: [
			{
				id: "relationships",
				title: "Relationships",
				content: [],
			},
		],
	};
	initial.versionMetadata.version = 1;
	return initial;
};
const latestPublished = (history: Version[]) =>
	history.reduce<Version | undefined>(
		(latest, entry) =>
			entry.publishMetadata && (!latest?.publishMetadata || entry.publishMetadata.timestamp >= latest.publishMetadata.timestamp)
				? entry
				: latest,
		undefined,
	);
const readRoutes = new Set([
	"load-manifest",
	"load-latest-saved-config",
	"load-config",
	"load-conf",
	"load-latest-config",
	"compute-conflict",
	"get-pinned-object",
	"managed-modules-on-branch",
]);
const datasetOfType = (typeId: string | undefined) => {
	if (!typeId) return undefined;
	const type = objectTypes().find(
		(entry) => entry.id === typeId || entry.rid === typeId,
	);
	if (type) return type.datasetRid;
	return resources.find(
		(resource) => resource.type === "dataset" && resource.name === typeId,
	)?.rid;
};
const typeAllowed = async (typeId: string | undefined, operation: string) => {
	const dataset = datasetOfType(typeId);
	if (!dataset) return true;
	return (await authorize(dataset, operation)).allowed;
};
const svc: Service = {
	name: "object-view-editor",
	prefix,
	handle: async (ctx) => {
		if (ctx.method !== "PUT" && !ctx.path.endsWith("/new-workshop-backed-tab")) return respond(ctx);
		await migrate();
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext('object-view/state'))`;
			return respond(ctx);
		});
	},
};
const respond = async ({ path, method, body, url }: Ctx) => {
		const state = await getState();
		const histories = new Map<string, Version[]>(state.histories);
		const publishDefaults = new Map<string, boolean>(state.publishDefaults);
		const managedModules: Resource[] = state.modules;
		for (const module of managedModules)
			if (!resources.some((resource) => resource.rid === module.rid))
				resources.push(module);

		const persist = async () => {
			state.histories = [...histories];
			state.publishDefaults = [...publishDefaults];
			state.modules = managedModules;
			await setState(state);
		};

		const parts = path.slice(prefix.length).split("/").filter(Boolean);
		const last = parts.at(-1);
		if (last === "has-permissions") {
			const permissions = (await body()) ?? {};
			const types = objectTypes();
			const entries = await Promise.all(
				["hasEditPermission", "hasPublishPermission"].map(async (key) => {
					const ids = Array.isArray(permissions[key]) ? permissions[key] : [];
					const results = await Promise.all(ids.map(async (id: string) => {
						const typeId = id.split(".").at(-1);
						const type = types.find((entry) => entry.id === id || entry.rid === id);
						const dataset = type
							? resources.find((resource) => resource.rid === type.datasetRid)
							: resources.find((resource) => resource.type === "dataset" && resource.name === typeId);
						const allowed = dataset
							? await can(currentUser().id, dataset.rid, "compass:edit")
							: currentUser().isAdmin && ["customers", "orders"].includes(typeId ?? "");
						return [id, allowed];
					}));
					return [key, Object.fromEntries(results)];
				}),
			);
			return json(Object.fromEntries(entries));
		}
		if (last === "profiles") return json(configuredProfiles);
		const requestBody = method === "GET" ? {} : ((await body()) ?? {});
		const identifier =
			parts[2] === "v2" || parts[2] === "v3" ? parts[3] : parts[2];
		const typeId = identifier?.split(".").at(-1);
		const key = `${typeId}:${branchOf(requestBody, url)}`;
		const history = histories.get(key) ?? [];
		const publishByDefault = publishDefaults.get(key) ?? publishDefaults.get(`${typeId}:main`) ?? true;
		const initial = defaultConfiguration(typeId);
		const reads =
			method === "GET" ||
			(last !== undefined && readRoutes.has(last)) ||
			last === "get-object-view-rids" ||
			last === "get-latest-version" ||
			last === "module-references";
		if (
			last !== "get-object-view-rids" &&
			last !== "get-latest-version" &&
			last !== "module-references" &&
			!(await typeAllowed(typeId, reads ? READ : WRITE))
		)
			return json(
				{ errorCode: "NOT_FOUND", errorName: "Default:NotFound" },
				{ status: 404 },
			);
		if (last === "publish-by-default") {
			if (method === "PUT") {
				const enabled = typeof requestBody === "boolean" ? requestBody : requestBody.publishByDefault;
				if (typeof enabled !== "boolean")
					return json({ errorCode: "INVALID_ARGUMENT", errorName: "ObjectView:InvalidConfiguration" }, { status: 400 });
				publishDefaults.set(key, enabled);
				await persist();
				return json(enabled);
			}
			return json(publishByDefault);
		}
		if (last === "load-manifest") {
			const request = requestBody;
			const entries = history
				.filter((entry) => !request.publishedOnly || entry.publishMetadata)
				.filter(
					(entry) =>
						request.pagingToken === undefined ||
						entry.versionMetadata.version < Number(request.pagingToken),
				)
				.toReversed();
			const page = entries.slice(0, request.pageSize ?? 20);
			return json({
				manifestPage: {
					entries: page.map((entry) => ({
						objectViewManifest: entry,
						isCompatible: true,
					})),
					...(entries.length > page.length
						? { nextPageToken: page.at(-1)?.versionMetadata.version }
						: {}),
				},
			});
		}
		if (
			last === "load-latest-saved-config" ||
			last === "load-config" ||
			last === "load-conf" ||
			last === "load-latest-config"
		) {
			const version = Number(parts.at(-2));
			if (Number.isNaN(version)) {
				if (last === "load-latest-saved-config" || branchOf(requestBody, url) !== "main") return json({ config: history.at(-1) ?? initial });
				return json({ config: latestPublished(history) ?? initial });
			}
			const config = [...history, initial].find((entry) => entry.versionMetadata.version === version);
			return config ? json({ config }) : resourceNotFound("ObjectView:VersionNotFound", { version });
		}
		if (last === "compute-conflict") {
			const latest = history.at(-1) ?? initial;
			const latestConfig = conflictFormat(latest.configuration);
			const original = isConfiguration(requestBody.originalConfig)
				? requestBody.originalConfig
				: latestConfig;
			const edited = isConfiguration(requestBody.editedConfig)
				? requestBody.editedConfig
				: original;
			const merged = mergeConfig(original, latestConfig, edited);
			if (requestBody.latestKnownHistoryVersion !== latest.versionMetadata.version) {
				return json({
					type: "withChanges",
					withChanges: {
						latestConfig,
						mergedConfig: merged,
						configUpdate: configDiff(latestConfig, merged),
						fromOriginalToLatestConfigDiff: configDiff(original, latestConfig),
						fromOriginalToMergedConfigDiff: configDiff(original, merged),
						versionMetadata: latest.versionMetadata,
					},
				});
			}
			return json({ type: "withoutChanges", withoutChanges: { configUpdate: configDiff(original, edited) } });
		}
		if (parts[0] === "v8" && parts[1] === "configuration" && parts.length === 5 && parts[3] === "rebase" && method === "PUT") {
			const branchRid = decodeURIComponent(parts[4]);
			if (branchRid === "main") return json({ errorCode: "INVALID_ARGUMENT", errorName: "ObjectView:InvalidRebaseBranch" }, 400);
			const branchKey = `${typeId}:${branchRid}`;
			const main = histories.get(`${typeId}:main`)?.at(-1) ?? initial;
			if (requestBody.expectedVersionOnMain !== main.versionMetadata.version)
				return json({ errorCode: "CONFLICT", errorName: "ObjectView:StaleMainVersion" }, { status: 409 });
			if (!isConfiguration(requestBody.config))
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "ObjectView:InvalidConfiguration" }, { status: 400 });
			const branchHistory = histories.get(branchKey) ?? [];
			const version: Version = {
				configuration: requestBody.config,
				parent: main.versionMetadata.version,
				versionMetadata: { version: (branchHistory.at(-1)?.versionMetadata.version ?? 0) + 1, timestamp: now(), userId: me.id },
			};
			histories.set(branchKey, [...branchHistory, version]);
			await persist();
			return json({ version: version.versionMetadata.version });
		}
		if (last === "store-config") {
			const request = requestBody;
			if (
				!isConfiguration(request.config)
			)
				return json(
					{
						errorCode: "INVALID_ARGUMENT",
						errorName: "ObjectView:InvalidConfiguration",
					},
					{ status: 400 },
				);
			const version: Version = {
				configuration: request.config,
				versionMetadata: {
					version: (history.at(-1)?.versionMetadata.version ?? 0) + 1,
					timestamp: now(),
					userId: me.id,
				},
				description: request.description,
				parent: request.parent,
			};
			if (publishByDefault)
				version.publishMetadata = {
					timestamp: now(),
					publisherId: me.id,
					isRepublished: false,
				};
			histories.set(key, [...history, version]);
			await persist();
			return json({
				type: "success",
				success: { versionMetadata: version.versionMetadata },
			});
		}
		if (last === "publish" || last === "description") {
			const version = history.find(
				(entry) => entry.versionMetadata.version === Number(parts.at(-2)),
			);
			if (!version)
				return json(
					{ errorCode: "NOT_FOUND", errorName: "ObjectView:VersionNotFound" },
					{ status: 404 },
				);
			if (last === "description") version.description = requestBody.description;
			else
				version.publishMetadata = {
					timestamp: now(),
					publisherId: me.id,
					isRepublished: !!version.publishMetadata,
				};
			await persist();
			return new Response(null, { status: 204 });
		}
		if (last === "new-workshop-backed-tab") {
			const rid = `ri.workshop.main.module.${crypto.randomUUID()}`;
			const module: Resource = {
				rid,
				name: `${typeId} overview`,
				type: "module" as never,
				parent: "ri.compass.main.folder.home",
				createdBy: me.id,
				createdAt: now(),
				updatedAt: now(),
			};
			resources.push(module);
			managedModules.push(module);
			state.moduleScopes ??= {};
			state.moduleScopes[rid] = key;
			await persist();
			return json({
				id: crypto.randomUUID(),
				metadata: { title: "Overview" },
				content: { type: "module", module: { moduleRid: rid } },
			});
		}
		if (last === "module-references") {
			const moduleId = requestBody.moduleId ?? requestBody.moduleRid;
			const readable = new Map<string, boolean>();
			for (const historyKey of histories.keys()) {
				const id = historyKey.split(":")[0];
				if (!readable.has(id)) readable.set(id, await typeAllowed(id, READ));
			}
			const references = [...histories]
				.filter(([historyKey]) => readable.get(historyKey.split(":")[0]))
				.flatMap(([historyKey, versions]) =>
				versions.flatMap((version) =>
					version.configuration.tabs
						.filter((tab: any) => tab.content?.module?.moduleRid === moduleId)
						.map((tab: any) => ({
							objectViewRid: objectViewRid(historyKey.split(":")[0]),
							objectTypeRid: `ri.ontology.main.object-type.${historyKey.split(":")[0]}`,
							tabId: tab.id,
							version: version.versionMetadata.version,
						})),
				),
			);
			return json({ moduleReferences: references });
		}
		if (last === "managed-modules-on-branch") {
			const referenced = new Set(history.flatMap((version) => version.configuration.tabs.map((tab: any) => tab.content?.module?.moduleRid)));
			return json(managedModules.filter((module) => state.moduleScopes?.[module.rid] === key || referenced.has(module.rid)));
		}
		if (last === "get-object-view-rids") {
			const objectTypeRids =
				requestBody.objectTypeRids ?? requestBody.objectTypes ?? [];
			return json(
				Object.fromEntries(
					objectTypeRids.map((rid: string) => [
						rid,
						objectViewRid(rid.split(".").at(-1)),
					]),
				),
			);
		}
		if (last === "get-latest-version") {
			const objectTypeRids =
				requestBody.objectTypeRids ?? requestBody.objectTypes ?? [];
			const versions = await Promise.all(
				objectTypeRids.map(async (rid: string) => {
					const id = rid.split(".").at(-1);
					if (!(await typeAllowed(id, READ))) return [];
					const latest =
						histories.get(`${id}:${branchOf(requestBody, url)}`)?.at(-1) ??
						defaultConfiguration(id);
					return [[rid, latest.versionMetadata.version]];
				}),
			);
			return json(Object.fromEntries(versions.flat()));
		}
		if (last === "set-pinned-object") {
			const objectRid = requestBody.objectRid;
			if (objectRid !== null && (typeof objectRid !== "string" || !objectRid))
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
			state.pinnedObjects = { ...state.pinnedObjects, [`${typeId}`]: objectRid };
			await persist();
			return json({});
		}
		if (last === "get-pinned-object")
			return json({
				objectTypeRid: identifier,
				objectViewRid: objectViewRid(typeId),
				objectRid: state.pinnedObjects?.[`${typeId}`] ?? null,
			});
		return undefined;
};
export default svc;
