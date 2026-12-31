import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { putReporterPlan, reporterPlans } from "../lib/spark-reporter-store";
import { type Ctx, json } from "../router";

const routes = [
	{ path: /^graph\/queryplan\/sparkExecutionId\/([^/]+)$/, kind: "graph", list: "sparkExecutionIds" },
	{ path: /^graph\/sparkJobId\/([^/]+)$/, kind: "rdd", list: "sparkJobIds" },
	{ path: /^queryplan\/v2\/sparkJobId\/([^/]+)\/([^/]+)$/, kind: "execution", list: "sparkExecutionIds" },
	{ path: /^queryplan\/sparkJobId\/([^/]+)\/([^/]+)$/, kind: "sparkJob", list: "sparkJobIds" },
	{ path: /^graph\/queryplan\/([^/]+)\/([^/]+)$/, kind: "graph" },
	{ path: /^graph\/rdd\/([^/]+)\/([^/]+)$/, kind: "rdd" },
	{ path: /^queryplan\/v3\/([^/]+)\/([^/]+)$/, kind: "execution" },
	{ path: /^queryplan\/v2\/([^/]+)\/([^/]+)\/(?:([^/]+)\/)?([^/]+)$/, kind: "execution", typedExecution: true },
	{ path: /^queryplan\/(?!v[23]\/)([^/]+)\/([^/]+)\/([^/]+)$/, kind: "sparkJob" },
];

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

const validId = (id: string) => /^\d+$/.test(id) && Number.isSafeInteger(Number(id));

export const planResponse = async ({method, body}: Ctx, path: string, jobKey: (id: string) => string) => {
	if (method !== "GET" && method !== "PUT") return;
	for (const route of routes) {
		const match = route.path.exec(path);
		if (!match) continue;
		const [, rawJob, rawId, third, fourth] = match;
		const job = jobKey(decodeURIComponent(rawJob));
		if (route.list) {
			if (method !== "GET") return;
			const type = rawId ? decodeURIComponent(rawId) : undefined;
			const plans = await reporterPlans(job);
			const ids = plans.filter(plan => plan.kind === route.kind && (!type || plan.planType === type || (!plan.planType && object(plan.value) && Object.hasOwn(plan.value, type)))).map(plan => Number(plan.id));
			return json({[route.list]: [...new Set(ids)].sort((a,b)=>a-b)});
		}
		if (route.typedExecution && (method === "PUT") !== (third !== undefined)) return;
		const numericId = decodeURIComponent(rawId);
		if (!validId(numericId)) return invalidArgument();
		const sparkJobId = route.typedExecution && third !== undefined ? decodeURIComponent(third) : undefined;
		if (sparkJobId !== undefined && !validId(sparkJobId)) return invalidArgument();
		const id = String(Number(numericId));
		const rawType = route.typedExecution ? fourth : third;
		const planType = rawType === undefined ? undefined : decodeURIComponent(rawType);
		if (method === "PUT") {
			const value = await body();
			if (value == null || (route.kind === "execution" && !planType && !object(value))) return invalidArgument();
			await putReporterPlan(job, {kind:route.kind, id, planType, sparkJobId: sparkJobId === undefined ? undefined : String(Number(sparkJobId)), value});
			return new Response(null, {status:204});
		}
		const matches = (await reporterPlans(job)).filter(plan => plan.id === id && plan.kind === route.kind);
		if (!matches.length) return resourceNotFound();
		if (route.kind !== "execution") {
			const plan = matches.find(plan => plan.planType === planType);
			return plan ? json(plan.value) : resourceNotFound();
		}
		const byType: Record<string, unknown> = Object.create(null);
		for (const plan of matches) {
			if (plan.planType) byType[plan.planType] = plan.value;
			else Object.assign(byType, plan.value);
		}
		return !planType ? json(byType) : Object.hasOwn(byType, planType) ? json(byType[planType]) : resourceNotFound();
	}
};
