import { kvGet, kvSet } from "../db";
import {
	acceptLinterFixProposal,
	clearLinterAutomation,
	computeLinterRecommendationsStats,
	createIssuesForLinterRecommendations,
	createLinterSchedule,
	deleteLinterSchedule,
	generateLinterFixProposal,
	getImpactSummariesByScheduleMap,
	getLinterRecommendation,
	getLinterSchedule,
	getSchedulesByRid,
	linterAutomationConfig,
	linterReadable,
	LinterError,
	linterRulesByPreset,
	listImpactSummariesForSchedule,
	listLinterSchedulesByNamespace,
	searchLinterRecommendations,
	setLinterAutomationEnabled,
	setLinterScheduleEnabled,
	triggerLinterSchedule,
	updateLinterRecommendations,
	updateLinterSchedule,
} from "../lib/linter-store";
import { type Ctx, json, type Service } from "../router";
import { deploymentCanManage, deploymentSchedule } from "./scheduler";

const notFound = (path: string) =>
	json(
		{
			errorCode: "NOT_FOUND",
			errorName: "Linter:ResourceNotFound",
			errorInstanceId: crypto.randomUUID(),
			parameters: { path },
		},
		{ status: 404 },
	);

const noContent = () => new Response(null, { status: 204 });

const asStrings = (value: unknown) =>
	Array.isArray(value) ? value.map(String) : [];

const listFromBody = (body: unknown, key: string) =>
	Array.isArray(body)
		? asStrings(body)
		: body && typeof body === "object"
			? asStrings((body as Record<string, unknown>)[key])
			: [];

const automationView = (rid: string) => ({
	...linterAutomationConfig(rid),
	sweepScheduleRid: rid,
});

const schedulePath = (route: string) => {
	const match = /^\/linter\/sweep-schedules\/([^/]+)(\/.*)?$/.exec(route);
	if (!match) return undefined;
	return { rid: decodeURIComponent(match[1]), rest: match[2] ?? "" };
};

const rulesRoute = (route: string) =>
	/^\/linter\/rules\/([^/]+)\/rules$/.exec(route)?.[1];

const refuseUnmanagedFix = (body: unknown) => {
	const rid = (body as { recommendationRid?: unknown } | null)?.recommendationRid;
	const rec = getLinterRecommendation(rid);
	if (!rec || rec.resource.type !== "SCHEDULE") return undefined;
	const schedule = deploymentSchedule(rec.resource.rid);
	if (!schedule || deploymentCanManage(schedule)) return undefined;
	return json(
		{
			errorCode: "PERMISSION_DENIED",
			errorName: "Default:PermissionDenied",
			errorInstanceId: crypto.randomUUID(),
			parameters: { scheduleRid: rec.resource.rid },
		},
		{ status: 403 },
	);
};

const handleLinter = async (ctx: Ctx, route: string): Promise<Response> => {
	try {
		return await routeLinter(ctx, route);
	} catch (error) {
		if (!(error instanceof LinterError)) throw error;
		return json(
			{
				errorCode: error.errorCode,
				errorName: error.errorName,
				errorInstanceId: crypto.randomUUID(),
				parameters: error.parameters,
			},
			{ status: error.status },
		);
	}
};

const routeLinter = async (ctx: Ctx, route: string): Promise<Response> => {
	const method = ctx.method.toUpperCase();
	const readable = await linterReadable();
	const preset = rulesRoute(route);
	if (preset !== undefined && method === "GET") {
		const key = decodeURIComponent(preset);
		const stored = await kvGet<string[]>("linter-rule-presets", key);
		const rules = stored ?? (Object.hasOwn(linterRulesByPreset, key) ? linterRulesByPreset[key] : undefined);
		if (!rules) return notFound(ctx.path);
		if (!stored) await kvSet("linter-rule-presets", key, rules);
		return json({ rules });
	}
	if (
		/^\/linter\/v[12]\/recommendations\/search$/.test(route) &&
		method === "POST"
	) {
		return json(searchLinterRecommendations(await ctx.body(), readable));
	}
	if (
		/^\/linter\/v[12]\/recommendations\/stats$/.test(route) &&
		method === "POST"
	) {
		return json(computeLinterRecommendationsStats(await ctx.body(), readable));
	}
	if (
		route === "/linter/recommendations/update-recommendations" &&
		method === "POST"
	) {
		return json(updateLinterRecommendations(await ctx.body()));
	}
	if (
		route === "/linter/recommendations/create-issues-from-recommendations" &&
		method === "POST"
	) {
		return json(createIssuesForLinterRecommendations(await ctx.body()));
	}
	if (
		(route === "/linter/fix/generateFixProposal" ||
			route === "/linter/fix/generateFixProposalV2") &&
		method === "POST"
	) {
		const body = await ctx.body();
		return refuseUnmanagedFix(body) ?? json(generateLinterFixProposal(body));
	}
	if (
		(route === "/linter/fix/acceptFixProposal" ||
			route === "/linter/fix/acceptFixProposalV2") &&
		method === "POST"
	) {
		const body = await ctx.body();
		return refuseUnmanagedFix(body) ?? json(acceptLinterFixProposal(body));
	}
	if (
		(route === "/linter/sweep-schedules/get-sweep-schedules" ||
			route === "/linter/sweep-schedules/get-bulk") &&
		method === "POST"
	) {
		const body = await ctx.body();
		const rids = listFromBody(body, "sweepScheduleRids");
		return json(getSchedulesByRid(rids, readable));
	}
	if (
		route === "/linter/sweep-schedules/get-sweep-schedules-by-namespace" &&
		method === "POST"
	) {
		const body = await ctx.body();
		return json(
			listLinterSchedulesByNamespace(listFromBody(body, "namespaceRids"), readable),
		);
	}
	if (
		route === "/linter/sweep-schedules/get-by-namespace" &&
		method === "POST"
	) {
		const body = await ctx.body();
		const namespaceRids = listFromBody(body, "namespaceRids");
		const out: Record<string, unknown[]> = {};
		for (const ns of namespaceRids) {
			out[ns] = listLinterSchedulesByNamespace([ns], readable);
		}
		return json(out);
	}
	if (
		(route === "/linter/sweep-schedules/create-sweep-schedules" ||
			route === "/linter/sweep-schedules/create") &&
		method === "POST"
	) {
		return json(createLinterSchedule(await ctx.body()));
	}
	if (
		route === "/linter/sweep-schedules/update-sweep-schedules" &&
		method === "POST"
	) {
		const body = (await ctx.body()) as { rid?: unknown };
		const schedule = updateLinterSchedule(body?.rid, body);
		return schedule ? json(schedule) : notFound(ctx.path);
	}
	if (route === "/linter/sweep-schedules/delete-sweep-schedules") {
		const body = (await ctx.body()) as unknown;
		const rids = Array.isArray(body)
			? body
			: listFromBody(body, "sweepScheduleRids").concat(
					asStrings([(body as { rid?: unknown })?.rid]),
				);
		for (const rid of rids) deleteLinterSchedule(rid);
		return noContent();
	}
	if (
		route === "/linter/sweep-schedules/enable-sweep-schedules" &&
		method === "POST"
	) {
		const body = await ctx.body();
		const rids = listFromBody(body, "sweepScheduleRids");
		return json(
			rids
				.map((rid) => setLinterScheduleEnabled(rid, true))
				.filter((schedule) => schedule !== undefined),
		);
	}
	if (
		route === "/linter/sweep-schedules/disable-sweep-schedules" &&
		method === "POST"
	) {
		const body = await ctx.body();
		const rids = listFromBody(body, "sweepScheduleRids");
		return json(
			rids
				.map((rid) => setLinterScheduleEnabled(rid, false))
				.filter((schedule) => schedule !== undefined),
		);
	}
	if (
		route === "/linter/sweep-schedules/impact-summaries" &&
		method === "POST"
	) {
		return json(getImpactSummariesByScheduleMap(await ctx.body(), readable));
	}
	if (
		route === "/linter/sweep-schedules/trigger-sweep-schedules" &&
		method === "POST"
	) {
		const body = await ctx.body();
		return json(
			listFromBody(body, "sweepScheduleRids")
				.map((rid) => triggerLinterSchedule(rid))
				.filter((schedule) => schedule !== undefined),
		);
	}
	if (
		route === "/linter/sweep-schedules/automation-bulk" &&
		method === "POST"
	) {
		const body = await ctx.body();
		const out: Record<string, ReturnType<typeof automationView>> = {};
		for (const rid of listFromBody(body, "sweepScheduleRids")) {
			const found = getLinterSchedule(rid);
			if (found && readable.sweep(found)) out[rid] = automationView(rid);
		}
		return json(out);
	}
	const target = schedulePath(route);
	if (target) {
		if (target.rest === "" && method === "PUT") {
			const updated = updateLinterSchedule(target.rid, await ctx.body());
			return updated ? json(updated) : notFound(ctx.path);
		}
		if (target.rest === "" && method === "DELETE") {
			return deleteLinterSchedule(target.rid)
				? noContent()
				: notFound(ctx.path);
		}
		const schedule = getLinterSchedule(target.rid);
		if (!schedule || !readable.sweep(schedule)) return notFound(ctx.path);
		if (target.rest === "/impact-summaries" && method === "POST") {
			const body = (await ctx.body()) as { lookbackDurationInDays?: number };
			return json(
				listImpactSummariesForSchedule(
					target.rid,
					typeof body?.lookbackDurationInDays === "number"
						? body.lookbackDurationInDays
						: undefined,
					readable,
				),
			);
		}
		if (target.rest === "/automation") {
			if (method === "PUT") {
				const body = (await ctx.body()) as { enabled?: unknown };
				const updated = setLinterAutomationEnabled(
					target.rid,
					body?.enabled !== false,
				);
				return updated ? json(automationView(target.rid)) : notFound(ctx.path);
			}
			if (method === "DELETE") {
				clearLinterAutomation(target.rid);
				return noContent();
			}
			if (method === "GET") return json(automationView(target.rid));
		}
		if (
			(target.rest === "/automation/enable" ||
				target.rest === "/automation/disable") &&
			method === "PUT"
		) {
			await ctx.body();
			const updated = setLinterAutomationEnabled(
				target.rid,
				target.rest.endsWith("/enable"),
			);
			return updated ? json(automationView(target.rid)) : notFound(ctx.path);
		}
		if (target.rest === "" && method === "GET") return json(schedule);
	}
	return notFound(ctx.path);
};

const linter: Service = {
	name: "linter",
	prefix: "/linter/api",
	handle: (ctx) => handleLinter(ctx, ctx.path.slice("/linter/api".length)),
};

export const linterSearch: Service = {
	name: "linterSearch",
	prefix: "/foundry-search/api",
	handle: (ctx) => {
		const route = ctx.path.slice("/foundry-search/api".length);
		if (!route.startsWith("/linter/")) return undefined;
		return handleLinter(ctx, route);
	},
};

export default linter;
