import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import {
	reporterJob, reporterModule, reporterResources, reporterUpdate,
	type ReporterJob, type ReporterModule, type ReporterStage, type ResourceEvent,
	updateReporterJob, updateReporterModule,
} from "../lib/spark-reporter-store";
import { type Ctx, json } from "../router";

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const noContent = () => new Response(null, {status:204});
const nonnegativeInteger = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const moduleId = (value: unknown) => typeof value === "string" ? value : object(value) ? value.moduleId ?? value.sparkModuleRid ?? value.rid : undefined;
const fields: Record<string, keyof ReporterJob> = {metadata:"metadata", envSettings:"envSettings", "incremental-resolution":"incrementalResolution"};

const updateModule = async (id: string, update: (module: ReporterModule) => ReporterModule) => {
	const user = currentUser();
	let allowed = false;
	await updateReporterModule(id, module => {
		allowed = user.isAdmin || module.createdBy === undefined || module.createdBy === user.id;
		return allowed ? {...update(module), createdBy:module.createdBy ?? user.id} : module;
	});
	return allowed ? noContent() : permissionDenied();
};

export const jobResponse = async (ctx: Ctx, path: string, jobKey: (id: string) => string) => {
	const {method, body} = ctx;
	const parts = path.split("/").map(decodeURIComponent);
	const [first, second, third, fourth] = parts;
	if ((path === "module" || path === "module/v2") && method === "POST") {
		const value = await body();
		const id = moduleId(value);
		if (!object(value) || typeof id !== "string" || !id) return invalidArgument();
		return updateModule(id, module => ({...module, ...value}));
	}
	if (first === "module" && second === "job" && parts.length === 3) {
		const jobId = jobKey(third);
		if (method === "POST") {
			const id = moduleId(await body());
			if (typeof id !== "string" || !id) return invalidArgument();
			await updateReporterJob(jobId, job => ({...job, moduleId:id}));
			return noContent();
		}
		if (method === "GET") {
			const job = await reporterJob(jobId);
			const module = job?.moduleId ? await reporterModule(job.moduleId) : undefined;
			return module || job?.moduleMetadata ? json({...module, ...job?.moduleMetadata}) : resourceNotFound();
		}
	}
	if (((first === "module" && parts.length === 2) || (first === "spark-module" && third === "executors" && parts.length === 3)) && method === "POST") {
		const value = await body();
		if (!nonnegativeInteger(value)) return invalidArgument();
		const field: keyof ReporterModule = first === "module" ? "maxJobConcurrency" : "executorCount";
		return updateModule(second, module => ({...module, [field]:value}));
	}
	if (first === "offset" && parts.length === 2 && method === "POST") {
		const delta = Number(second);
		if (!Number.isSafeInteger(delta)) return invalidArgument();
		await reporterUpdate("eventOffset", {offset:0}, value => ({offset:value.offset + delta}));
		return noContent();
	}
	if (first === "owningRid" && second === "register" && parts.length === 4 && method === "POST") {
		await updateReporterJob(jobKey(third), job => ({...job, owningRid:fourth}));
		return noContent();
	}
	if (first === "transactions" && second === "register" && parts.length === 3 && method === "POST") {
		const value = await body();
		if (!Array.isArray(value) && !object(value)) return invalidArgument();
		await updateReporterJob(jobKey(third), job => ({...job, transactions:value}));
		return noContent();
	}
	if (first === "module-metadata" && parts.length === 2 && method === "POST") {
		const value = await body();
		if (!object(value)) return invalidArgument();
		await updateReporterJob(jobKey(second), job => ({...job, moduleMetadata:value}));
		return noContent();
	}
	if (Object.hasOwn(fields, first) && parts.length === 2) {
		const field = fields[first];
		if (method === "POST") {
			const value = await body();
			if (!object(value)) return invalidArgument();
			await updateReporterJob(jobKey(second), job => ({...job, [field]:value}));
			return noContent();
		}
		if (method === "GET") {
			const value = (await reporterJob(jobKey(second)))?.[field];
			return value === undefined ? resourceNotFound() : json(value);
		}
	}
	if (first === "jobs" && parts.length === 3 && ["start", "finish", "dependencies"].includes(third)) {
		const id = jobKey(second);
		if (method === "GET" && third === "dependencies") {
			const value = (await reporterJob(id))?.dependencies;
			return value === undefined ? resourceNotFound() : json(value);
		}
		if (method === "POST") {
			const value = await body();
			if (value == null) return invalidArgument();
			await updateReporterJob(id, job => third === "dependencies" ? {...job, dependencies:value} : third === "start" ? {...job, started:value, isFinished:false} : {...job, finished:value, isFinished:true});
			return noContent();
		}
	}
	if (first === "job" && third === "finished" && parts.length === 3 && method === "POST") {
		await updateReporterJob(jobKey(second), job => ({...job, isFinished:true}));
		return noContent();
	}
	if (second === "finish" && parts.length === 2 && method === "POST") {
		const value = await body();
		if (value == null) return invalidArgument();
		return updateModule(first, module => ({...module, finished:value}));
	}
	if (first === "resources" && parts.length >= 2 && parts.length <= 3) {
		if (parts.length === 2 && method === "GET") {
			const job = await reporterJob(jobKey(second));
			return job ? json(reporterResources(job)) : resourceNotFound();
		}
		if (parts.length === 3 && ["reserved", "released"].includes(third) && method === "POST") {
			const value = await body();
			if (!object(value)) return invalidArgument();
			for (const field of ["cores", "timestamp", "scheduledCoreSec"]) {
				if (value[field] !== undefined && (typeof value[field] !== "number" || !Number.isFinite(value[field]) || (value[field] as number) < 0)) return invalidArgument();
			}
			const event: ResourceEvent = {...value, timestamp:typeof value.timestamp === "number" ? value.timestamp : Date.now()};
			const field = third === "reserved" ? "reservations" : "releases";
			await updateReporterJob(jobKey(second), job => ({...job, [field]:[...(job[field] ?? []), event]}));
			return noContent();
		}
	}
	if (parts.length === 4 && method === "POST" && /^\d+$/.test(third) && /^\d+$/.test(fourth)) {
		const value = await body();
		if (!object(value) || !object(value.stageAttemptInfo) || !nonnegativeInteger(Number(third)) || !nonnegativeInteger(Number(fourth)) || Number(fourth) >= 1024) return invalidArgument();
		const info = value.stageAttemptInfo;
		const attempt = info.stageAttemptId;
		if ((info.stageId !== undefined && info.stageId !== Number(third)) || (info.attemptNumber !== undefined && info.attemptNumber !== Number(fourth)) || (attempt !== undefined && (!object(attempt) || (attempt.stageId !== undefined && attempt.stageId !== Number(third)) || (attempt.attemptNumber !== undefined && attempt.attemptNumber !== Number(fourth))))) return invalidArgument();
		const progress = {...value, stageAttemptInfo:{...info, stageAttemptId:{...(object(attempt) ? attempt : {}), stageId:Number(third), attemptNumber:Number(fourth)}}} as ReporterStage;
		await updateReporterJob(jobKey(second), job => {
			const stageId = String(Number(third));
			const attempts = [...(job.stages?.[stageId] ?? [])];
			attempts[Number(fourth)] = progress;
			return {...job, moduleId:job.moduleId ?? first, stages:{...job.stages, [stageId]:attempts}};
		});
		return noContent();
	}
};
