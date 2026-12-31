import { kvGet, kvSet, migrate, pg, transaction } from "../db";

export type ReporterStage = {
	stageAttemptInfo: { stageId?: number; attemptNumber?: number; stageStatus?: string; [key: string]: unknown };
	[key: string]: unknown;
};

export type ReporterJob = {
	metadata?: Record<string, unknown>;
	envSettings?: unknown;
	dependencies?: unknown;
	incrementalResolution?: unknown;
	moduleId?: string;
	moduleMetadata?: Record<string, unknown>;
	owningRid?: string;
	transactions?: unknown;
	started?: unknown;
	finished?: unknown;
	isFinished?: boolean;
	stages?: Record<string, ReporterStage[]>;
	reservations?: ResourceEvent[];
	releases?: ResourceEvent[];
};

export type ReporterModule = {
	rid?: string;
	moduleId?: string;
	sparkModuleRid?: string;
	createdBy?: string;
	maxJobConcurrency?: number;
	executorCount?: number;
	finished?: unknown;
	[key: string]: unknown;
};

export type ResourceEvent = {
	cores?: number;
	timestamp?: number;
	scheduledCoreSec?: number;
	[key: string]: unknown;
};

export type ReporterPlan = {
	kind: string;
	id: string;
	planType?: string;
	sparkJobId?: string;
	value: unknown;
};

export const reporterGet = <T>(key: string) => kvGet<T>("spark-reporter", key);

export const reporterUpdate = async <T>(key: string, initial: T, update: (value: T) => T) => {
	await migrate();
	return transaction(async () => {
		await pg`select pg_advisory_xact_lock(hashtext(${`spark-reporter:${key}`}))`;
		const value = update((await reporterGet<T>(key)) ?? initial);
		await kvSet("spark-reporter", key, value);
		return value;
	});
};

export const reporterJob = (id: string) => reporterGet<ReporterJob>(`job:${id}`);
export const updateReporterJob = (id: string, update: (job: ReporterJob) => ReporterJob) =>
	reporterUpdate(`job:${id}`, {}, update);

export const reporterModule = (id: string) => reporterGet<ReporterModule>(`module:${id}`);
export const updateReporterModule = (id: string, update: (module: ReporterModule) => ReporterModule) =>
	reporterUpdate(`module:${id}`, {}, update);

export const reporterPlans = async (job: string) => (await reporterGet<ReporterPlan[]>(`plans:${job}`)) ?? [];

export const putReporterPlan = (job: string, plan: ReporterPlan) =>
	reporterUpdate<ReporterPlan[]>(`plans:${job}`, [], (plans) => [
		...plans.filter((old) => old.kind !== plan.kind || old.id !== plan.id || old.planType !== plan.planType),
		plan,
	]);

export const reporterResources = (job: ReporterJob) => {
	const reservations = job.reservations ?? [];
	const releases = job.releases ?? [];
	const scheduledCoreSec = releases.reduce((sum, event, index) => {
		if (typeof event.scheduledCoreSec === "number") return sum + event.scheduledCoreSec;
		const reserved = reservations[index];
		if (!reserved || typeof reserved.timestamp !== "number" || typeof event.timestamp !== "number") return sum;
		return sum + Math.max(0, event.timestamp - reserved.timestamp) / 1000 * (reserved.cores ?? 0);
	}, 0);
	return { scheduledCoreSec, reservations, releases };
};
