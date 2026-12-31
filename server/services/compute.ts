import {
	cancelJob,
	computeSettings,
	getJob,
	isProviderId,
	isWorkload,
	jobResult,
	listJobs,
	blobPath,
	hasBlob,
	setWorkloadProvider,
	stageStream,
	verifyToken,
} from "../lib/compute";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/compute/api";

const forbidden = () => json({ error: "only admins can call this api" }, { status: 403 });
const notFound = () => json({ error: "not found" }, { status: 404 });

const io = async (token: string, method: string, req: Request) => {
	const key = verifyToken(token, method);
	if (!key) return json({ error: "the signed url is invalid or expired" }, { status: 403 });
	if (method === "GET")
		return hasBlob(key)
			? new Response(Bun.file(blobPath(key)), {
					headers: { "content-type": "application/octet-stream" },
				})
			: notFound();
	try {
		await stageStream(key, req.body);
	} catch (error) {
		return json({ error: error instanceof Error ? error.message : String(error) }, { status: 507 });
	}
	return new Response(null, { status: 204 });
};

export default {
	name: "compute",
	prefix,
	async handle({ path, method, req, body }) {
		const rest = path.slice(prefix.length).replace(/\/+$/, "");
		const token = rest.match(/^\/io\/([^/]+)$/)?.[1];
		if (token && (method === "GET" || method === "PUT")) return io(token, method, req);
		if (!currentUser().isAdmin) return forbidden();
		if (rest === "/settings" && method === "GET") return json(await computeSettings());
		if (rest === "/settings" && method === "PUT") {
			const request = ((await body()) ?? {}) as Record<string, unknown>;
			const entries = Object.entries(
				(request.workloads ?? {}) as Record<string, unknown>,
			);
			if (!entries.length)
				return json({ error: "send workloads as an object of workload to provider" }, { status: 400 });
			for (const [workload, provider] of entries) {
				if (!isWorkload(workload))
					return json({ error: `unknown workload ${workload}` }, { status: 400 });
				if (!isProviderId(provider))
					return json({ error: `unknown provider ${String(provider)}` }, { status: 400 });
			}
			for (const [workload, provider] of entries)
				await setWorkloadProvider(workload as never, provider as never);
			return json(await computeSettings());
		}
		if (rest === "/providers" && method === "GET")
			return json((await computeSettings()).providers);
		if (rest === "/jobs" && method === "GET") return json({ values: await listJobs() });
		const match = rest.match(/^\/jobs\/([^/]+)(?:\/(logs|cancel))?$/);
		if (!match) return notFound();
		const job = await getJob(decodeURIComponent(match[1]));
		if (!job) return notFound();
		if (!match[2] && method === "GET") return json(job);
		if (match[2] === "logs" && method === "GET") {
			const result = jobResult(job.id);
			return json({
				id: job.id,
				state: job.state,
				logs: job.logs,
				stdout: result?.stdout ?? null,
				stderr: result?.stderr ?? null,
			});
		}
		if (match[2] === "cancel" && method === "POST") return json(await cancelJob(job.id));
		return notFound();
	},
} satisfies Service;
