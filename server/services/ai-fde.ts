import { getUser } from "../lib/accounts";
import {
	type ContextItem,
	createThread,
	deleteThread,
	enrollmentSettings,
	isRecord,
	type Json,
	ownThread,
	ownThreads,
	reachableItems,
	save,
	type Thread,
	touch,
	userSettings,
} from "../lib/ai-fde-store";
import { endpointNotFound, resourceNotFound } from "../lib/conjure";
import { pg } from "../db";
import { agentTaskStatus, runningAgentTasks } from "./agent-engine";
import { gluttonImportRoute } from "./glutton-import";
import { gothamActivityRoute } from "./gotham-activity-consumer";
import { videoConfigRoute } from "../lib/video-app-config";
import { wireTitaniumConfigRoute } from "../lib/wire-titanium-config";
import { workbenchRoute } from "../lib/workbench";
import { currentUser } from "../lib/current-user";
import { geotimeCatalog } from "../lib/geotime-catalog";
import { gaiaMapRoute } from "../lib/gaia-map";
import { geotimeCatalogAdmin } from "../lib/geotime-catalog-admin";
import { geotimeCatalogDebug } from "../lib/geotime-catalog-debug";
import { gothamTypeMapping } from "./ontology-gotham-type-mapping";
import { geotimeCatalogExtras } from "../lib/geotime-catalog-extras";
import { aiFdeMaintenance } from "../lib/ai-fde-maintenance";
import { markingsHeldBy, markingsOf, notHeldBy } from "../lib/markings-enforce";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { polisSearch } from "../lib/polis-search";
import { type Handler, json, type Service } from "../router";
import { stencilRoute } from "./_stencil";
import { dslRoute } from "./codex-hub";
import { icebergSettingsRoute } from "./iceberg-settings";
import dataHealth from "./data-health";
import ontologyMetadata from "./ontology-metadata";
import { namespacedConfiguration } from "./dossier-internal-configuration";
import edgeControlPanel from "./edge-control-panel";
import { actionTypeOrganizations } from "./action-type-organizations";
import { appConfigHandler } from "./gfis";
import geotimeManagement from "./geotime-management";
import geotimeSearch from "./geotime-search";
import geotimeSpecInfo from "./geotime-spec-info";
import geotimeDebug from "./geotime-debug";
import tilesDebug from "./tiles-debug";
import integrationObservability from "./integration-observability";
import libraryApprovalPolicy from "./library-builder-approval-policy";
import { handleEddie } from "./eddie";
import { handleLogicExecution } from "./logic-execution";
import { regionsRoute, updateObjectSession } from "./fusion";
import { emailPreview } from "./recipes";
import report from "./report";
import vector from "./vector";
import contour from "./contour";
import { workbookV1Route } from "./workbook-v1";
import monocleSearch from "./monocle-search";
import { handleSearchAround } from "./search-around";
import { handleSecureTunnels } from "./secure-tunnels";
import { handleSecureDevelopmentSpace } from "./secure-development-space";
import mapSymbolManagement from "./map-symbol-management";
import { kairosRoute } from "./kairos";
import helios from "./helios";
import { handleNetworkPolicy } from "./network-policy";
import revDbImport from "./revdb-import";

const prefix = "/ai-fde/api";

const segment = (value: string) => {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
};

const fail = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters: Json = {},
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

const notFound = (threadId: string) =>
	fail(404, "NOT_FOUND", "Default:NotFound", { threadId });

const invalid = (message: string) =>
	fail(400, "INVALID_ARGUMENT", "Default:InvalidArgument", { message });

const versionMismatch = (thread: Thread, provided: unknown) =>
	fail(409, "CONFLICT", "AiFde:ThreadVersionMismatch", {
		threadId: thread.id,
		providedVersion: String(provided),
		expectedVersion: String(thread.version),
	});

const metadata = (thread: Thread) => ({
	id: thread.id,
	name: thread.name,
	createdAt: thread.createdAt,
	lastUpdatedAt: thread.updatedAt,
	threadVersion: String(thread.version),
	agentState: thread.agentState,
	contextItemsOrder: thread.order,
	applicationType: thread.applicationType,
});

const redactedMetadata = (thread: Thread) => ({
	id: thread.id,
	createdAt: thread.createdAt,
	lastUpdatedAt: thread.updatedAt,
});

const lostMarkings = (thread: Thread) => notHeldBy({ id: thread.ownerId }, thread.markings ?? []);

const lostThreadIds = async (threads: Thread[]) => {
	const lost = new Set(await notHeldBy(currentUser(), [...new Set(threads.flatMap((thread) => thread.markings ?? []))]));
	return new Set(threads.filter((thread) => thread.markings?.some((id) => lost.has(id))).map((thread) => thread.id));
};

const applyMarkings = async (thread: Thread, written: unknown) => {
	const rids = new Set(JSON.stringify(written)?.match(/\bri\.[a-z0-9-]+\.[a-z0-9-]*\.[a-z0-9-]+\.[\w-]+(?:\.[\w-]+)*/g) ?? []);
	const found = [...rids].flatMap(markingsOf).filter((id) => !thread.markings?.includes(id));
	if (!found.length) return;
	const held = new Set((await markingsHeldBy(thread.ownerId)).map(({ id }) => id));
	const added = found.filter((id) => held.has(id));
	if (!added.length) return;
	thread.markings = [...new Set([...(thread.markings ?? []), ...added])];
	save();
};

const contentsOf = (thread: Thread) => {
	const reachable = reachableItems(thread, thread.order);
	return thread.items.filter((item) => reachable.has(item.id));
};

const restItem = (item: ContextItem) => ({
	contextItemId: item.id,
	typeAndVersion: {
		contextItemType: item.type,
		contextItemVersion: item.version,
	},
	content: item.content,
	fallbackMessages: item.fallbackMessages,
	childContextItemsOrder: item.childOrder,
});

const nameFrom = (value: unknown) => {
	if (typeof value === "string") return value;
	if (!isRecord(value)) return undefined;
	const named = value.name ?? value.defaultName ?? value.autoGeneratedName;
	if (typeof named === "string") return named;
	const nested = value.custom ?? value.default ?? value.autoGenerated;
	return isRecord(nested) ? nameFrom(nested) : undefined;
};

const writeItems = (thread: Thread, items: unknown[]) => {
	for (const raw of items) {
		if (!isRecord(raw) || typeof raw.contextItemId !== "string") continue;
		const typeAndVersion = isRecord(raw.typeAndVersion)
			? raw.typeAndVersion
			: {};
		const item: ContextItem = {
			id: raw.contextItemId,
			type: String(typeAndVersion.contextItemType ?? "unknown"),
			version: Number(typeAndVersion.contextItemVersion ?? 0),
			content: Array.isArray(raw.content) ? raw.content : [],
			fallbackMessages: Array.isArray(raw.fallbackMessages)
				? raw.fallbackMessages
				: [],
			childOrder: Array.isArray(raw.childContextItemsOrder)
				? raw.childContextItemsOrder.map(String)
				: [],
		};
		const index = thread.items.findIndex((entry) => entry.id === item.id);
		if (index < 0) thread.items.push(item);
		else thread.items[index] = item;
	}
};

const applyOrder = (thread: Thread, order: unknown) => {
	if (!Array.isArray(order)) return;
	thread.order = order.map(String);
	const reachable = reachableItems(thread, thread.order);
	thread.items = thread.items.filter((item) => reachable.has(item.id));
};

const updateThread = async (thread: Thread, body: Json) => {
	if (String(body.currentVersion) !== String(thread.version))
		return versionMismatch(thread, body.currentVersion);
	if (Array.isArray(body.itemsToWrite)) writeItems(thread, body.itemsToWrite);
	applyOrder(thread, body.itemIdsInOrder);
	touch(thread);
	const answer = metadata(thread);
	await applyMarkings(thread, body.itemsToWrite);
	return json({ metadata: answer });
};

const updateMetadata = async (thread: Thread, body: Json) => {
	if (String(body.currentVersion) !== String(thread.version))
		return versionMismatch(thread, body.currentVersion);
	const name = nameFrom(body.threadNameModification);
	if (name?.trim()) thread.name = name.trim();
	if (isRecord(body.agentStateModification))
		thread.agentState = {
			...thread.agentState,
			...body.agentStateModification,
		};
	touch(thread);
	const answer = metadata(thread);
	await applyMarkings(thread, body.agentStateModification);
	return json({ metadata: answer });
};

const forkThread = (thread: Thread, body: Json) => {
	const forkFrom = String(body.forkFrom ?? "");
	const cut = thread.order.indexOf(forkFrom);
	if (cut < 0) return invalid(`context item ${forkFrom} is not in the thread`);
	const name = nameFrom(body.threadName)?.trim() || `(Fork) ${thread.name}`;
	const forked = createThread({
		name,
		applicationType: thread.applicationType,
		agentState: structuredClone(thread.agentState),
	});
	forked.order = thread.order.slice(0, cut + 1);
	const reachable = reachableItems(thread, forked.order);
	forked.items = structuredClone(
		thread.items.filter((item) => reachable.has(item.id)),
	);
	if (thread.markings) forked.markings = [...thread.markings];
	touch(forked);
	return json({ forkedThreadId: forked.id, metadata: metadata(forked) });
};

const threadRoute = async (
	thread: Thread,
	action: string,
	method: string,
	body: Json,
	url: URL,
) => {
	if (action !== "delete-thread" && (await lostMarkings(thread)).length) {
		if (action === "metadataV2" && method === "GET") return json({ type: "redacted", redacted: redactedMetadata(thread) });
		return fail(403, "PERMISSION_DENIED", "Default:PermissionDenied", { threadId: thread.id });
	}
	if (action === "contents" && method === "GET")
		return json({
			contextItems: contentsOf(thread).map(restItem),
			threadVersion: String(thread.version),
		});
	if (action === "contentsV2" && method === "GET")
		return json({
			contextItems: contentsOf(thread).map(restItem),
			threadVersion: String(thread.version),
			nextPageToken: null,
		});
	if (action === "contentsV3" && method === "PUT") {
		const all = contentsOf(thread);
		const offset = Math.max(0, Number(body.pageToken) || 0);
		const size = Math.min(500, Math.max(1, Number(body.pageSize) || 50));
		const next = offset + size;
		return json({
			contextItems: all.slice(offset, next).map(restItem),
			threadVersion: String(thread.version),
			nextPageToken: next < all.length ? String(next) : null,
		});
	}
	if (action === "update" && method === "PUT")
		return updateThread(thread, body);
	if (action === "metadata" && method === "PUT")
		return updateMetadata(thread, body);
	if (action === "metadata" && method === "GET") return json(metadata(thread));
	if (action === "metadataV2" && method === "GET")
		return json({ type: "full", full: metadata(thread) });
	if (action === "delete-thread" && method === "DELETE") {
		const provided =
			body.currentVersion ?? url.searchParams.get("currentVersion");
		if (provided != null && String(provided) !== String(thread.version))
			return versionMismatch(thread, provided);
		deleteThread(thread.id);
		return json({});
	}
	if (action === "fork" && method === "POST") return forkThread(thread, body);
	return undefined;
};

const listThreads = async (url: URL, versioned: boolean) => {
	const type = url.searchParams.get("applicationType");
	const before = url.searchParams.get("beforeTimestamp");
	const size = Math.max(
		1,
		Number(url.searchParams.get(versioned ? "pageSize" : "desiredPageSize")) ||
			50,
	);
	const own = ownThreads();
	const lost = await lostThreadIds(own);
	const threads = own
		.filter((thread) => !type || thread.applicationType === type)
		.filter((thread) => !before || thread.updatedAt < before)
		.filter((thread) => versioned || !lost.has(thread.id))
		.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
		.slice(0, size);
	return json(
		versioned
			? {
					threads: threads.map((thread) =>
						lost.has(thread.id)
							? { type: "redacted", redacted: redactedMetadata(thread) }
							: { type: "full", full: metadata(thread) },
					),
				}
			: { threads: threads.map(metadata) },
	);
};

const updateSection = (
	current: Json,
	change: unknown,
	apply: (modification: Json) => Json,
) => {
	if (!isRecord(change) || change.type !== "modification") return current;
	return isRecord(change.modification) ? apply(change.modification) : current;
};

const updateUserSettings = (body: Json) => {
	const settings = userSettings();
	settings.attributionSettings = updateSection(
		settings.attributionSettings,
		body.attributionSettings,
		(modification) => {
			const { defaultProjectRid, ...rest } = {
				...settings.attributionSettings,
				...modification,
			};
			return typeof defaultProjectRid === "string" && defaultProjectRid
				? { ...rest, defaultProjectRid }
				: rest;
		},
	);
	const skills = updateSection(
		settings.skillEnablementSettings.skillConfigs,
		body.skillEnablementSettings,
		(modification) =>
			isRecord(modification.skillConfigs)
				? {
						...settings.skillEnablementSettings.skillConfigs,
						...modification.skillConfigs,
					}
				: settings.skillEnablementSettings.skillConfigs,
	);
	settings.skillEnablementSettings = { skillConfigs: skills };
	settings.modelSelectionSettings = updateSection(
		settings.modelSelectionSettings,
		body.modelSelectionSettings,
		(modification) => ({ ...settings.modelSelectionSettings, ...modification }),
	);
	settings.bulkToolApprovalSettings = updateSection(
		settings.bulkToolApprovalSettings,
		body.bulkToolApprovalSettings,
		(modification) => modification,
	);
	save();
	return json(settings);
};

const modelCategories = ["FAST", "BALANCED", "SMART"];

const enrollmentRoute = (rest: string, method: string, body: Json) => {
	if (rest === "/promoted-skills/resolved" && method === "GET")
		return json({ skills: enrollmentSettings(enrollmentRid).promotedSkills });
	if (rest === "/main-agent-model-category/resolved" && method === "GET") {
		const category =
			enrollmentSettings(enrollmentRid).modelSettings.mainAgentModelCategory;
		return json({
			modelCategory: modelCategories.includes(String(category))
				? category
				: "BALANCED",
		});
	}
	const match = /^\/([^/]+)\/(promoted-skills|model-settings)$/.exec(rest);
	if (!match) return undefined;
	const settings = enrollmentSettings(segment(match[1]));
	if (match[2] === "promoted-skills") {
		if (method === "GET") return json({ skills: settings.promotedSkills });
		if (method !== "PUT") return undefined;
		if (!currentUser().isAdmin)
			return fail(403, "PERMISSION_DENIED", "Default:PermissionDenied");
		const skills = body.skills ?? {};
		if (!isRecord(skills)) return invalid("skills must be an object");
		settings.promotedSkills = skills;
		save();
		return json({ skills });
	}
	if (method === "GET") return json(settings.modelSettings);
	if (method !== "PUT") return undefined;
	if (!currentUser().isAdmin)
		return fail(403, "PERMISSION_DENIED", "Default:PermissionDenied");
	if (
		body.mainAgentModelCategory != null &&
		!modelCategories.includes(String(body.mainAgentModelCategory))
	)
		return invalid("mainAgentModelCategory must be FAST, BALANCED or SMART");
	settings.modelSettings = body;
	save();
	return json(settings.modelSettings);
};

const adminRoute = async (rest: string, body: Json) => {
	if (rest !== "/remove-markings" && rest !== "/load-lost-markings")
		return undefined;
	const requests = Array.isArray(body.requests) ? body.requests : [];
	const { id } = currentUser();
	return json({
		responses: await Promise.all(requests.map(async (request) => {
			const threadId = isRecord(request) ? String(request.threadId ?? "") : "";
			const userId = isRecord(request) ? request.userId : undefined;
			const thread = ownThread(threadId);
			if (!thread || (userId != null && String(userId) !== id))
				return { type: "failure", failure: { threadId } };
			const lost = await lostMarkings(thread);
			if (rest === "/remove-markings" && thread.markings?.length) {
				if (!currentUser().isAdmin) return { type: "failure", failure: { threadId } };
				delete thread.markings;
				save();
				return { type: "success", success: { lostMarkings: [] } };
			}
			return { type: "success", success: { lostMarkings: lost.map((id) => [id]) } };
		})),
	});
};

const configRoute = appConfigHandler(prefix);

const errorEnhancer = (rest: string, input: Json) => {
	if (rest === "/error-enhancer/is-enabled") {
		const appId = input.appId ?? input.application ?? input.applicationType;
		const enabled = new Set(["authoring-app", "job-tracker-app", "streaming-app", "data-ingestion-app", "vs-code"]);
		return json(appId == null || enabled.has(String(appId)) ? { type: "enabled", enabled: {} } : { type: "disabled", disabled: { reason: "UNSUPPORTED_APPLICATION" } });
	}
	if (rest !== "/error-enhancer/explain") return undefined;
	if (typeof input.error !== "string" || !input.error.trim()) return invalid("error is required");
	const context = isRecord(input.context) ? input.context : {};
	const rules = [
		[/permission|forbidden|unauthorized/i, "permissions", "Check the resource permissions and the identity used by this operation."],
		[/timeout|timed out|deadline/i, "timeout", "Reduce the input size or increase the operation timeout before retrying."],
		[/memory|heap|\boom\b/i, "memory", "Reduce the working set or use a runtime with more memory."],
		[/syntax|parse/i, "syntax", "Check the reported line and expression for invalid syntax."],
	] as const;
	const rule = rules.find(([pattern]) => pattern.test(String(input.error)));
	const location = [context.jobId, context.repositoryRid, context.datasetRid].find((value) => typeof value === "string" && /^[\w.-]{1,128}$/.test(value));
	const explanation = rule ? `This is a ${rule[1]} failure. ${rule[2]}` : "The operation failed. Inspect the first failing operation and its inputs before retrying.";
	return json({ response: { type: "basic", basic: { explanation: `${explanation}${location ? ` Context: ${location}.` : ""}` } } });
};

const codeAssistErrorPrefix = "/code-assist-proxy/api/error-enhancer";
export const codeAssistErrorEnhancer = {
	name: "code-assist-error-enhancer",
	prefix: codeAssistErrorPrefix,
	async handle({ method, path, body }) {
		if (method !== "POST") return undefined;
		const input = await body();
		return errorEnhancer(`/error-enhancer${path.slice(codeAssistErrorPrefix.length)}`, isRecord(input) ? input : {});
	},
} satisfies Service;

const route: Handler = async (ctx) => {
	const video = await videoConfigRoute(ctx);
	if (video) return video;
	const wireConfig = await wireTitaniumConfigRoute(ctx);
	if (wireConfig) return wireConfig;
	const workbench = await workbenchRoute(ctx);
	if (workbench) return workbench;
	const { path, method, body, url } = ctx;
	const networkPolicy = await handleNetworkPolicy(ctx);
	if (networkPolicy) return networkPolicy;
	const rest = path.slice(prefix.length);
	if (method === "GET" && rest === "/user/is-admin") {
		const user = await getUser(currentUser().id);
		return json(user?.isAdmin ?? currentUser().isAdmin);
	}
	if (method === "GET" && rest === "/user/systems") {
		const rows = await pg`select distinct value->>'mpxSystemId' as id from kv where namespace = 'gotham-artifact-import' and value ? 'mpxSystemId' order by id`;
		return json({ systems: Object.fromEntries(rows.filter((row) => row.id).map((row) => [row.id, { systemName: row.id }])) });
	}
	const organizations = await actionTypeOrganizations(ctx, rest);
	if (organizations) return organizations;
	const edge = await edgeControlPanel.handle(ctx);
	if (edge) return edge;
	const config = await namespacedConfiguration(ctx, path.slice(prefix.length));
	if (config) return config;
	const dsl = await dslRoute(method, path.slice(prefix.length), ctx);
	if (dsl) return dsl;
	if (path.startsWith(`${prefix}/application/configs/custom/`)) return configRoute(ctx);
	if (rest === "/monitoring/global/statuses")
		return dataHealth.handle({ ...ctx, path: `/data-health/api${rest}` });
	if (rest.startsWith("/regions/v1/")) return regionsRoute(rest, method, body);
	const fusionObjectSession = rest.match(/^\/objects\/([^/]+)\/sources\/(force-update|update)$/);
	if (fusionObjectSession && method === "POST")
		return updateObjectSession(segment(fusionObjectSession[1]), fusionObjectSession[2] === "force-update");
	const parts = rest.split("/").filter(Boolean);
	if (parts[0] === "spaces") return handleSecureDevelopmentSpace(ctx);
	if (parts[0] === "secure-tunnels") return handleSecureTunnels(ctx);
	const payload = ["GET", "DELETE"].includes(method) ? {} : await body();
	const input = isRecord(payload) ? payload : {};

	if (rest.startsWith("/error-enhancer/") && method === "POST") return errorEnhancer(rest, input);

	if (rest === "/preview/email" && method === "PUT")
		return json({ content: emailPreview(input) });

	if (rest === "/settings") {
		if (method === "GET") return json(userSettings());
		if (method === "POST") return updateUserSettings(input);
	}
	if (parts[0] === "enrollment-settings")
		return enrollmentRoute(
			rest.slice("/enrollment-settings".length),
			method,
			input,
		);
	if (parts[0] === "admin")
		return adminRoute(rest.slice("/admin".length), input);
	if (parts[0] === "search-around") return handleSearchAround(ctx);
	if (parts[0] !== "threads") return undefined;

	if (rest === "/threads/user-threads" && method === "GET")
		return listThreads(url, false);
	if (rest === "/threads/user-threads-v2" && method === "GET")
		return listThreads(url, true);
	if (rest === "/threads/create" && method === "POST") {
		const name = nameFrom(input.threadName)?.trim();
		if (!name) return invalid("threadName is required");
		const thread = createThread({
			name,
			applicationType: String(input.applicationType ?? ""),
			agentState: input.agentState,
		});
		if (Array.isArray(input.contextItems)) {
			writeItems(thread, input.contextItems);
			thread.order = thread.items.map((item) => item.id);
			save();
		}
		await applyMarkings(thread, [input.contextItems, input.agentState]);
		return json({ threadId: thread.id, metadata: metadata(thread) });
	}

	if (parts.length !== 3) return undefined;
	const thread = ownThread(segment(parts[1]));
	if (!thread) return notFound(parts[1]);
	return threadRoute(thread, parts[2], method, input, url);
};

export default {
	name: "ai-fde",
	prefix,
	handle: async (ctx) => {
		const rest = ctx.path.slice(prefix.length);
		if (rest.startsWith("/execute")) {
			const result = await handleLogicExecution(ctx, rest);
			if (result) return result;
		}
		if (ctx.method === "GET") {
			const running = rest.match(/^\/task\/agent\/([^/]+)\/running-tasks$/);
			if (running) return json({ runningTasks: runningAgentTasks(segment(running[1])) });
			const status = rest.match(/^\/task\/([^/]+)\/status$/);
			if (status) {
				const runId = segment(status[1]);
				const task = agentTaskStatus(runId);
				return task ? json(task) : resourceNotFound("Default:NotFound", { runId });
			}
		}
		if (rest.startsWith("/report/")) return vector.handle({ ...ctx, path: `${vector.prefix}${rest}` });
		if (ctx.method === "POST" && rest === "/report-to-dashboard/migrate-from-reports")
			return contour.handle({ ...ctx, path: `${contour.prefix}${rest}` });
		if (rest.startsWith("/ontology/approvals/experimental/"))
			return ontologyMetadata.handle({
				...ctx,
				path: `${ontologyMetadata.prefix}${rest}`,
			});
		if (
			rest.startsWith("/diff-tests/") ||
			rest.startsWith("/pipelines-v2/") ||
			rest.startsWith("/pipeline-export/") ||
			rest.startsWith("/logic/") ||
			rest.startsWith("/logic-work-state/") ||
			/^\/[^/]+\/approval-policy(?:\/test-policy-migration)?$/.test(rest)
		) {
			const response = await handleEddie({ ...ctx, path: `/eddie/api${rest}` });
			if (response) return response;
		}
		if (
			rest.startsWith("/report-lock/") ||
			rest.startsWith("/replacements/") ||
			/^\/(?:attachments\/(?:upload\/v2\/[^/]+|[^/]+(?:\/(?:exists|metadata|trash))?)|configuration\/(?:attachment|frontend|widget-backends))$/.test(rest)
		) {
			const response = await report.handle({ ...ctx, path: `${report.prefix}${rest}` });
			if (response) return response;
		}
		if (rest === "/check-features" || rest === "/notepad/v0/semanticSearch") {
			const response = await monocleSearch.handle({
				...ctx,
				path: `${monocleSearch.prefix}${rest}`,
			});
			if (response) return response;
		}
		return (
			(ctx.path.startsWith(`${revDbImport.prefix}/`)
				? await revDbImport.handle(ctx)
				: undefined) ??
			(await gothamActivityRoute(ctx)) ??
			(await gluttonImportRoute(ctx)) ??
			(await mapSymbolManagement.handle(ctx)) ??
			(await icebergSettingsRoute(ctx)) ??
			(await polisSearch(ctx)) ??
			(await gaiaMapRoute(ctx)) ??
			(await aiFdeMaintenance(ctx)) ??
			(await gothamTypeMapping(ctx)) ??
			(await geotimeCatalog(ctx)) ??
			(await geotimeCatalogAdmin(ctx)) ??
			(await geotimeCatalogDebug(ctx)) ??
			(await geotimeCatalogExtras(ctx)) ??
			(await geotimeManagement.handle(ctx)) ??
			(await geotimeSearch.handle(ctx)) ??
			(await geotimeSpecInfo.handle(ctx)) ??
			(await geotimeDebug.handle(ctx)) ??
			(await tilesDebug.handle(ctx)) ??
			(await integrationObservability.handle(ctx)) ??
			(await libraryApprovalPolicy.handle(ctx)) ??
			(await workbookV1Route(ctx)) ??
			(await helios.handle(ctx)) ??
			(await route(ctx)) ??
			(await kairosRoute(ctx)) ??
			(await stencilRoute(ctx)) ??
			endpointNotFound("AiFdeService", ctx.method, ctx.path)
		);
	},
} satisfies Service;

const messageContent = (content: unknown): Json => {
	if (!isRecord(content)) return { __typename: "AiFdeTextMessage", text: "" };
	const part = (value: unknown): Json => {
		if (!isRecord(value)) return { __typename: "AiFdeTextMessage", text: "" };
		if (value.type === "image" && isRecord(value.image))
			return {
				__typename: "AiFdeImageMessage",
				image: source(value.image, "AiFdeImageMessageContentBase64"),
			};
		if (value.type === "document" && isRecord(value.document))
			return {
				__typename: "AiFdeDocumentMessage",
				title: value.document.title ?? null,
				source: source(value.document.source, "AiFdeDocumentSourceBase64"),
			};
		return { __typename: "AiFdeTextMessage", text: String(value.text ?? "") };
	};
	const source = (value: unknown, base64Type: string): Json => {
		const wrapped = isRecord(value) ? value : {};
		const inner = isRecord(wrapped.base64)
			? wrapped.base64
			: isRecord(wrapped.mediaSet)
				? wrapped.mediaSet
				: wrapped;
		return wrapped.type === "mediaSet"
			? { __typename: "AiFdeMediaItemReference", ...inner }
			: { __typename: base64Type, ...inner };
	};
	if (content.type === "toolUsage" && isRecord(content.toolUsage))
		return {
			__typename: "AiFdeToolUsageMessage",
			toolUseId: content.toolUsage.toolUseId,
			toolName: content.toolUsage.toolName,
			toolInput: content.toolUsage.toolInput ?? {},
		};
	if (content.type === "toolResponse" && isRecord(content.toolResponse)) {
		const result = isRecord(content.toolResponse.result)
			? content.toolResponse.result
			: {};
		const success = isRecord(result.success) ? result.success : {};
		const error = isRecord(result.error) ? result.error : {};
		return {
			__typename: "AiFdeToolResponseMessage",
			toolUseId: content.toolResponse.toolUseId,
			toolResponse:
				result.type === "error"
					? {
							__typename: "AiFdeToolResponseError",
							error: part(error.content),
						}
					: {
							__typename: "AiFdeToolResponseSuccess",
							content: (Array.isArray(success.contents)
								? success.contents
								: []
							).map(part),
						},
		};
	}
	if (content.type === "thinking" && isRecord(content.thinking)) {
		const thinking = content.thinking.modelSpecifiedThinking;
		const specified = isRecord(thinking) ? thinking : {};
		const claude = isRecord(specified.claude) ? specified.claude : {};
		const openai = isRecord(specified.openai) ? specified.openai : {};
		const gemini = isRecord(specified.gemini) ? specified.gemini : {};
		return {
			__typename: "AiFdeThinkingMessage",
			modelSpecifiedThinking:
				specified.type === "openai"
					? { __typename: "AiFdeOpenAiThinking", ...openai }
					: specified.type === "gemini"
						? { __typename: "AiFdeGeminiThinking", ...gemini }
						: { __typename: "AiFdeClaudeThinking", ...claude },
		};
	}
	return part(content);
};

const graphqlItem = (item: ContextItem) => ({
	__typename: "AiFdeFrontendContextItem",
	id: item.id,
	_id: `AiFdeFrontendContextItem:${item.id}`,
	content: Array.isArray(item.content)
		? (item.content[0] ?? null)
		: item.content,
	contextItemType: item.type,
	contextItemVersion: item.version,
	childContextItemsOrder: item.childOrder,
	fallbackMessages: item.fallbackMessages.map((message) => ({
		__typename: "AiFdeMessage",
		role: isRecord(message) ? message.role : "USER",
		contents:
			isRecord(message) && Array.isArray(message.contents)
				? message.contents.map(messageContent)
				: [],
	})),
});

const graphqlMetadata = (thread: Thread) => ({
	__typename: "AiFdeFullThreadMetadata",
	_id: `AiFdeFullThreadMetadata:${thread.id}`,
	id: thread.id,
	name: thread.name,
	createdAt: thread.createdAt,
	lastUpdatedAt: thread.updatedAt,
	version: String(thread.version),
	agentState: thread.agentState,
	contextItemsOrder: thread.order,
});

const graphqlRedacted = (thread: Thread) => ({
	__typename: "AiFdeRedactedThreadMetadata",
	_id: `AiFdeRedactedThreadMetadata:${thread.id}`,
	...redactedMetadata(thread),
});

export const contextItemsPage = async (
	threadId: string,
	args: Record<string, unknown>,
) => {
	const thread = ownThread(threadId);
	if (!thread) return null;
	const all = (await lostMarkings(thread)).length ? [] : contentsOf(thread);
	const offset = Math.max(0, Number(args.pageToken) || 0);
	const size = Math.min(500, Math.max(1, Number(args.pageSize) || 50));
	const next = offset + size;
	return {
		__typename: "AiFdeContextItemPage",
		contextItems: all.slice(offset, next).map(graphqlItem),
		nextPageToken: next < all.length ? String(next) : null,
	};
};

export const aiFdeResolvers: Record<
	string,
	(args: Record<string, unknown>) => unknown
> = {
	aiFdeThreadV2: async (args) => {
		const thread = ownThread(String(args.id));
		if (!thread) return null;
		const lost = (await lostMarkings(thread)).length > 0;
		const full = lost ? null : graphqlMetadata(thread);
		return {
			__typename: "AiFdeThreadV2",
			_id: `AiFdeThreadV2:${thread.id}`,
			id: thread.id,
			metadata: full,
			metadataV3: full ?? graphqlRedacted(thread),
			contextItemsV2: {
				__typename: "AiFdeContextItemPage",
				contextItems: lost ? [] : contentsOf(thread).map(graphqlItem),
				nextPageToken: null,
			},
		};
	},
	aiFdeThreadsV2: async (args) => {
		const size = Math.max(1, Number(args.pageSize) || 50);
		const own = ownThreads();
		const lost = await lostThreadIds(own);
		return own
			.filter(
				(thread) =>
					!args.applicationType ||
					thread.applicationType === args.applicationType,
			)
			.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
			.slice(0, size)
			.map((thread) => (lost.has(thread.id) ? graphqlRedacted(thread) : graphqlMetadata(thread)));
	},
	createAiFdeThreadV2: async (args) => {
		const name = String(args.threadName ?? "").trim();
		if (!name) return null;
		const thread = createThread({
			name,
			applicationType: String(args.applicationType ?? ""),
			agentState: args.agentState,
		});
		await applyMarkings(thread, args.agentState);
		return {
			__typename: "AiFdeThreadV2",
			_id: `AiFdeThreadV2:${thread.id}`,
			id: thread.id,
			version: String(thread.version),
		};
	},
	deleteAiFdeThread: (args) => {
		const thread = ownThread(String(args.threadId));
		if (!thread || String(args.threadVersion) !== String(thread.version))
			return false;
		deleteThread(thread.id);
		return true;
	},
};
