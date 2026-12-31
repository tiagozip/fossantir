import { json, type Service } from "../router";

type ComputeModuleJob = {
	jobId: string;
	appRid: string;
	queryType: string;
	query: unknown;
	temporaryCredentialsAuthToken: string;
	authHeader: string;
	createdAt: string;
};

type StoredResult = {
	jobId: string;
	contentType: string;
	body: unknown;
	rawBody: string;
	receivedAt: string;
};

const prefix = "/interactive-module/api";
const pending: ComputeModuleJob[] = [];
const issued = new Map<string, string>();
const jobApps = new Map<string, string>();
const results = new Map<string, StoredResult>();
const cancelled = new Set<string>();
const waiters = new Map<string, (result: StoredResult) => void>();
const tokens = new Map<string, string>();
const schemasByApp = new Map<string, unknown[]>();
let latestSchemas: unknown[] = [];

export const issueModuleToken = (appRid: string) => {
	const token = `cm-${crypto.randomUUID()}`;
	tokens.set(token, appRid);
	return token;
};

export const moduleLoad = (appRid: string) =>
	pending.filter((job) => job.appRid === appRid).length +
	[...issued.values()].filter((owner) => owner === appRid).length;

export const revokeModuleTokens = (appRid: string) => {
	for (const [token, owner] of tokens) if (owner === appRid) tokens.delete(token);
	schemasByApp.delete(appRid);
	for (let index = pending.length - 1; index >= 0; index--)
		if (pending[index]?.appRid === appRid) pending.splice(index, 1);
};

const appOf = (req: Request) =>
	tokens.get((req.headers.get("module-auth-token") ?? "").trim()) ?? "";

const empty = () => new Response(null, { status: 204 });

const error = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters: Record<string, unknown> = {},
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

const unauthorized = () =>
	error(401, "UNAUTHORIZED", "InteractiveModule:Unauthorized", {
		reason: "missing Module-Auth-Token",
	});

const notFound = (jobId: string) =>
	error(404, "NOT_FOUND", "InteractiveModule:JobNotFound", { jobId });

const parseBody = (text: string) => {
	if (!text.length) return null;
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
};

const hasModuleToken = (req: Request) =>
	tokens.has((req.headers.get("module-auth-token") ?? "").trim());

const maxBodyBytes = 4194304;

export const enqueueComputeModuleJob = (
	queryType: string,
	query: unknown,
	options: Partial<
		Pick<ComputeModuleJob, "authHeader" | "temporaryCredentialsAuthToken" | "appRid">
	> = {},
) => {
	const job: ComputeModuleJob = {
		jobId: crypto.randomUUID(),
		appRid: options.appRid ?? "",
		queryType,
		query,
		temporaryCredentialsAuthToken:
			options.temporaryCredentialsAuthToken ?? "token-data",
		authHeader: options.authHeader ?? "auth-header",
		createdAt: new Date().toISOString(),
	};
	pending.push(job);
	if (job.appRid) jobApps.set(job.jobId, job.appRid);
	return job.jobId;
};

export const computeModuleJobApp = (jobId: string) => jobApps.get(jobId);

export const computeModuleJobStatus = (jobId: string) => {
	if (cancelled.has(jobId)) return "CANCELLED";
	if (results.has(jobId)) return "SUCCEEDED";
	if (issued.has(jobId)) return "RUNNING";
	if (pending.some((job) => job.jobId === jobId)) return "QUEUED";
	return null;
};

export const cancelComputeModuleJob = (jobId: string) => {
	const index = pending.findIndex((job) => job.jobId === jobId);
	if (index >= 0) pending.splice(index, 1);
	const wasIssued = issued.delete(jobId);
	const hadResult = results.delete(jobId);
	const existed = index >= 0 || wasIssued || hadResult;
	if (existed) cancelled.add(jobId);
	return existed;
};

export const readComputeModuleResult = (jobId: string) => results.get(jobId);

export const takeComputeModuleResult = (jobId: string) => {
	const result = results.get(jobId);
	if (result) results.delete(jobId);
	return result;
};

export const awaitComputeModuleResult = (jobId: string, timeoutMs: number) =>
	new Promise<StoredResult | undefined>((done) => {
		const ready = takeComputeModuleResult(jobId);
		if (ready) return done(ready);
		const timer = setTimeout(() => {
			waiters.delete(jobId);
			const index = pending.findIndex((job) => job.jobId === jobId);
			if (index >= 0) pending.splice(index, 1);
			done(undefined);
		}, timeoutMs);
		waiters.set(jobId, (result) => {
			clearTimeout(timer);
			waiters.delete(jobId);
			results.delete(jobId);
			done(result);
		});
	});

export const getComputeModuleSchemas = (appRid?: string) =>
	appRid === undefined ? latestSchemas : (schemasByApp.get(appRid) ?? []);

export const resetInteractiveModuleState = () => {
	pending.length = 0;
	issued.clear();
	jobApps.clear();
	results.clear();
	cancelled.clear();
	waiters.clear();
	tokens.clear();
	schemasByApp.clear();
	latestSchemas = [];
};

const svc: Service = {
	name: "interactiveModuleApi",
	prefix,
	handle: async ({ path, method, req, body }) => {
		const rest = path.slice(prefix.length);
		if (!rest.startsWith("/internal-query/")) return undefined;
		if (!hasModuleToken(req)) return unauthorized();
		if (Number(req.headers.get("content-length") ?? 0) > maxBodyBytes)
			return error(413, "REQUEST_ENTITY_TOO_LARGE", "InteractiveModule:BodyTooLarge");

		if (rest === "/internal-query/job" && method === "GET") {
			const appRid = appOf(req);
			const index = pending.findIndex((entry) => entry.appRid === appRid);
			if (index < 0) return empty();
			const [job] = pending.splice(index, 1);
			if (!job) return empty();
			issued.set(job.jobId, job.appRid);
			return json({
				computeModuleJobV1: {
					jobId: job.jobId,
					queryType: job.queryType,
					query: job.query,
					temporaryCredentialsAuthToken: job.temporaryCredentialsAuthToken,
					authHeader: job.authHeader,
				},
			});
		}

		const resultMatch = /^\/internal-query\/results\/([^/]+)$/.exec(rest);
		if (resultMatch && method === "POST") {
			const jobId = decodeURIComponent(resultMatch[1] ?? "");
			if (issued.get(jobId) !== appOf(req)) return notFound(jobId);
			const rawBody = await req.text();
			if (rawBody.length > maxBodyBytes)
				return error(413, "REQUEST_ENTITY_TOO_LARGE", "InteractiveModule:BodyTooLarge");
			const result = {
				jobId,
				contentType: req.headers.get("content-type") ?? "application/octet-stream",
				body: parseBody(rawBody),
				rawBody,
				receivedAt: new Date().toISOString(),
			};
			results.set(jobId, result);
			issued.delete(jobId);
			waiters.get(jobId)?.(result);
			return empty();
		}

		if (rest === "/internal-query/schemas" && method === "POST") {
			const value = await body();
			latestSchemas = Array.isArray(value) ? value : [value];
			const appRid = appOf(req);
			if (appRid) schemasByApp.set(appRid, latestSchemas);
			return empty();
		}

		return undefined;
	},
};

export default svc;
