import { kvGet, kvSet, pg } from "../db";
import { authorize } from "../lib/access";
import { listUsers } from "../lib/accounts";
import {
	invalidArgument,
	permissionDenied,
	resourceNotFound,
} from "../lib/conjure";
import { enrollmentExists } from "../lib/enrollment-store";
import { type Resource, resources } from "../lib/store";
import { json, type Service } from "../router";
import { isTrashed } from "./compass";
import enrollmentPermissions from "./enrollments-permissions";
import { objectTypes, rowsOfAsync } from "./phonograph2-objects";
import { accountRidForProject } from "./resource-policy-manager";
import { usageAccountRid } from "./usage-aggregator";

type Scope =
	| { type: "enrollmentRid"; enrollmentRid: string }
	| { type: "usageAccountRid"; usageAccountRid: string };
type Widget = {
	position: number;
	metadata: Record<string, unknown>;
	type: Record<string, unknown>;
};

const prefix = "/usage-aggregator/api/metric-widgets/enrollment";
const defaultEnrollment =
	"ri.resource-policy-manager..resource-management-enrollment.fossantir";
const defaultControlPanelEnrollment =
	"ri.control-panel.main.enrollment.fossantir";

const resourceTypes: Record<string, string[]> = {
	FOUNDRY_DATASET: ["dataset"],
	CARBON_WORKSPACE: ["carbon-workspace"],
	CODE_REPOSITORY: ["code-repository"],
	COMPASS_FOLDER: ["compass-folder", "compass-project"],
	CONTOUR_ANALYSIS: ["contour-analysis"],
	FUSION_SHEET: ["fusion-document"],
	MAGRITTE_SOURCE: ["magritte-source", "magritte-sap-source-adapter"],
	NOTEPAD_DOCUMENT: ["notepad"],
	PIPELINE: ["eddie-pipeline"],
	QUIVER_ANALYSIS: ["quiver-analysis"],
	QUIVER_DASHBOARD: ["quiver-dashboard"],
	REPORT: ["report"],
	RESTRICTED_VIEW: ["restricted-view"],
	SLATE_APPLICATION: ["slate-document"],
	TEMPLATE: ["template"],
	WORKSHOP_MODULE: ["module"],
};

const projectOf = (resource: Resource) => {
	const seen = new Set<string>();
	let cursor: Resource | undefined = resource;
	while (cursor && !seen.has(cursor.rid)) {
		if (cursor.type === "compass-project") return cursor.rid;
		seen.add(cursor.rid);
		cursor = resources.find((r) => r.rid === cursor?.parent);
	}
	return undefined;
};

const knownEnrollment = async (enrollment: string) => {
	if (
		enrollment === defaultEnrollment ||
		enrollment === defaultControlPanelEnrollment
	)
		return true;
	if (await enrollmentExists(enrollment)) return true;
	const stored = await kvGet<
		Array<{ rid: string; controlPanelEnrollmentRid?: string }>
	>("resource-policy-manager", "enrollments");
	return Boolean(
		stored?.some(
			(e) =>
				e.rid === enrollment || e.controlPanelEnrollmentRid === enrollment,
		),
	);
};

const knownUsageAccount = async (enrollment: string, accountRid: string) => {
	if (accountRid === usageAccountRid) return true;
	const state = await kvGet<{
		accounts?: Array<[string, { enrollmentRid?: string }]>;
	}>("resource-policy-manager", "accounts");
	return Boolean(
		state?.accounts?.some(
			([rid, acc]) =>
				rid === accountRid &&
				(!acc.enrollmentRid || acc.enrollmentRid === enrollment),
		),
	);
};

const svc: Service = {
	name: "value-metrics",
	prefix,
	handle: async (ctx) => {
		const match = ctx.path
			.slice(prefix.length)
			.match(/^\/([^/]+)\/(set-widgets|get-widgets|get-value|delete-widget)$/);
		if (!match) return undefined;
		const [, encodedEnrollment, operation] = match;
		if (ctx.method !== (operation === "delete-widget" ? "DELETE" : "POST"))
			return undefined;

		const enrollment = decodeURIComponent(encodedEnrollment);
		if (!(await knownEnrollment(enrollment))) return resourceNotFound();

		const input = (await ctx.body()) ?? {};
		const scope: Scope = input.scope ?? {
			type: "enrollmentRid",
			enrollmentRid: enrollment,
		};
		if (
			scope.type === "enrollmentRid"
				? scope.enrollmentRid !== enrollment
				: scope.type !== "usageAccountRid" ||
					typeof scope.usageAccountRid !== "string"
		)
			return invalidArgument("ValueMetrics:InvalidWidgetConfiguration");

		if (
			scope.type === "usageAccountRid" &&
			!(await knownUsageAccount(enrollment, scope.usageAccountRid))
		) {
			return resourceNotFound(
				"UsageAggregator:UsageAccountNotFoundInEnrollment",
				{
					notFoundUsageAccountRid: scope.usageAccountRid,
					enrollmentRid: enrollment,
				},
			);
		}

		const writing = operation === "set-widgets" || operation === "delete-widget";
		const permPath = `${enrollmentPermissions.prefix}/${writing ? "edit" : "view"}-metric-widgets/${encodeURIComponent(enrollment)}`;
		const permRes = await enrollmentPermissions.handle({
			...ctx,
			path: permPath,
			method: "GET",
			url: new URL(permPath, ctx.url),
		});
		if (!permRes || !(await permRes.json())) return permissionDenied();

		const key = JSON.stringify([
			enrollment,
			scope.type,
			scope.type === "usageAccountRid" ? scope.usageAccountRid : enrollment,
		]);

		if (operation === "get-widgets") {
			return json({
				metricWidgets: (await kvGet<Widget[]>("value-metric-widgets", key)) ?? [],
			});
		}

		if (operation === "set-widgets") {
			if (
				!Array.isArray(input.metricWidgets) ||
				input.metricWidgets.some(
					(w: Widget) =>
						!w ||
						!Number.isInteger(w.position) ||
						w.position < 0 ||
						!w.metadata ||
						!w.type ||
						(scope.type !== "enrollmentRid" && w.type.type === "typeUserCount"),
				)
			)
				return invalidArgument("ValueMetrics:InvalidWidgetConfiguration");
			if (
				new Set(input.metricWidgets.map((w: Widget) => w.position)).size !==
				input.metricWidgets.length
			)
				return invalidArgument("ValueMetrics:InvalidWidgetConfiguration");
			const ordered = [...input.metricWidgets].sort(
				(a: Widget, b: Widget) => a.position - b.position,
			);
			await kvSet("value-metric-widgets", key, ordered);
			return json({});
		}

		if (operation === "delete-widget") {
			if (!Number.isInteger(input.position) || input.position < 0)
				return invalidArgument("ValueMetrics:InvalidWidgetConfiguration");
			const widgets = (await kvGet<Widget[]>("value-metric-widgets", key)) ?? [];
			if (!widgets.some((widget) => widget.position === input.position)) return json({});
			const remaining = widgets
				.filter((w) => w.position !== input.position)
				.map((w, position) => ({ ...w, position }));
			await kvSet("value-metric-widgets", key, remaining);
			return json({});
		}

		const type = input.type;
		if (!type || typeof type.type !== "string")
			return invalidArgument("ValueMetrics:InvalidWidgetConfiguration");

		const inScope = async (resource: Resource) => {
			if (isTrashed(resource) || !(await authorize(resource.rid)).allowed)
				return false;
			if (scope.type === "enrollmentRid") return true;
			const project = projectOf(resource);
			if (!project) return false;
			return accountRidForProject(project) === scope.usageAccountRid;
		};

		if (type.type === "typeCompassResourceCount") {
			const kind = type.typeCompassResourceCount?.compassResourceType;
			const allowed = typeof kind === "string" && Object.hasOwn(resourceTypes, kind)
				? resourceTypes[kind]
				: undefined;
			if (!allowed)
				return invalidArgument("ValueMetrics:InvalidWidgetConfiguration");
			let count = 0;
			for (const resource of resources) {
				if (allowed.includes(resource.type) && (await inScope(resource)))
					count++;
			}
			return json({ value: { type: "safeLongValue", safeLongValue: count } });
		}

		if (type.type === "typeOntologyResourceCount") {
			const config = type.typeOntologyResourceCount;
			const objectType = objectTypes().find(
				(t) => t.rid === config?.objectTypeRid,
			);
			if (!objectType) return resourceNotFound();
			const resource = resources.find((r) => r.rid === objectType.datasetRid);
			if (!resource || !(await inScope(resource))) return permissionDenied();
			const rows = await rowsOfAsync(objectType);
			const dateField =
				typeof config?.datePropertyRid === "string"
					? config.datePropertyRid.split(".").at(-1)
					: undefined;
			if (
				dateField &&
				!objectType.fields.some(
					(f) => f.name === dateField && ["DATE", "TIMESTAMP"].includes(f.type),
				)
			)
				return invalidArgument("ValueMetrics:InvalidWidgetConfiguration");
			const nowMs = Date.now();
			const cutoff = nowMs - 30 * 86_400_000;
			const count = dateField
				? rows.filter((r) => {
						const ts = Date.parse(r[dateField]);
						return ts >= cutoff && ts <= nowMs;
					}).length
				: rows.length;
			return json({ value: { type: "safeLongValue", safeLongValue: count } });
		}

		if (type.type === "typeUserCount") {
			if (scope.type !== "enrollmentRid")
				return invalidArgument("ValueMetrics:InvalidWidgetConfiguration");
			const kind = type.typeUserCount?.userCountType;
			if (kind !== "ALL_USERS" && kind !== "ACTIVE_USERS")
				return invalidArgument("ValueMetrics:InvalidWidgetConfiguration");
			const users = await listUsers();
			const cutoff = Date.now() - 30 * 86_400_000;
			const count = users.filter(
				(u) =>
					u.status === "active" &&
					(kind === "ALL_USERS" ||
						(u.lastSeenAt != null && Date.parse(u.lastSeenAt) >= cutoff)),
			).length;
			return json({ value: { type: "safeLongValue", safeLongValue: count } });
		}

		if (type.type === "typeOntologyObjectTypeInteractionCount") {
			const objectType = objectTypes().find(
				(t) =>
					t.rid ===
					type.typeOntologyObjectTypeInteractionCount?.ontologyObjectTypeRid,
			);
			if (!objectType) return resourceNotFound();
			const resource = resources.find((r) => r.rid === objectType.datasetRid);
			if (!resource || !(await inScope(resource))) return permissionDenied();
			const [auditRow] =
				await pg`select count(*)::integer as count from audit_log where ts >= now() - interval '30 days' and outcome = 'success' and (rid = ${objectType.rid} or detail->>'objectTypeRid' = ${objectType.rid})`;
			const [actionRow] =
				await pg`select count(*)::integer as count from action_records where applied_at >= now() - interval '30 days' and reverted = false and (edits::text like ${`%${objectType.id}%`} or edits::text like ${`%${objectType.rid}%`})`;
			return json({
				value: {
					type: "safeLongValue",
					safeLongValue: Number(auditRow.count) + Number(actionRow.count),
				},
			});
		}

		return invalidArgument("ValueMetrics:InvalidWidgetConfiguration");
	},
};

export default svc;
