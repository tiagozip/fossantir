import { kvGet, kvSet, pg } from "../db";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/fossantir/api/flink/clusters";
const clusters = "flink:clusters";
const jobs = "flink:jobs";
const jars = "flink:jars";
const list = async <T>(namespace: string, clusterRid?: string) => {
	const rows = clusterRid
		? await pg`select value from kv where namespace = ${namespace} and value->>'clusterRid' = ${clusterRid} order by key`
		: await pg`select value from kv where namespace = ${namespace} order by key`;
	return rows.map((row) => row.value as T);
};
type Cluster = { rid: string; name: string; endpoint: string; createdBy: string; createdAt: string };
type Job = { clusterRid: string; jobId: string; jarId: string; submittedAt: string; submittedBy: string; state?: string };

const upstream = async (cluster: Cluster, path: string, init: RequestInit = {}) => {
	const response = await fetch(`${cluster.endpoint}${path}`, { ...init, redirect: "error", signal: AbortSignal.timeout(30000) });
	if (!response.ok) throw new Error(`Flink ${response.status}: ${(await response.text()).slice(0, 1000)}`);
	const text = await response.text();
	return text ? JSON.parse(text) : {};
};
const invalid = (message: string) => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument", parameters: { message } }, 400);
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
const jsonRequest = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export default {
	name: "flink-clusters",
	prefix,
	async handle({ path, method, req, body }) {
		if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
		const suffix = path.slice(prefix.length);
		try {
			if (!suffix && method === "GET") return json({ values: await list<Cluster>(clusters) });
			if (!suffix && method === "POST") {
				const input = await body();
				if (typeof input?.name !== "string" || !input.name.trim() || typeof input.endpoint !== "string") return invalid("name and endpoint are required");
				const endpoint = URL.parse(input.endpoint);
				if (!endpoint) return invalid("endpoint must be a valid URL");
				if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) return invalid("endpoint must be an HTTP URL without credentials, query or fragment");
				const cluster: Cluster = { rid: `ri.flink.main.cluster.${crypto.randomUUID()}`, name: input.name.trim(), endpoint: endpoint.href.replace(/\/+$/, ""), createdBy: currentUser().id, createdAt: new Date().toISOString() };
				const overview = await upstream(cluster, "/overview");
				if (typeof overview["flink-version"] !== "string") return invalid("endpoint is not a Flink cluster");
				await kvSet(clusters, cluster.rid, cluster);
				return json(cluster, 201);
			}
			const match = /^\/([^/]+)(?:\/(.*))?$/.exec(suffix);
			if (!match) return undefined;
			const cluster = await kvGet<Cluster>(clusters, decodeURIComponent(match[1]));
			if (!cluster) return missing();
			const action = match[2] ?? "";
			if (!action && method === "GET") return json({ ...cluster, overview: await upstream(cluster, "/overview") });
			if (action === "jars" && method === "POST") {
				const form = await req.formData();
				const jar = form.get("jarfile");
				if (!(jar instanceof File) || !jar.name.endsWith(".jar") || jar.size === 0 || jar.size > 100 * 1024 * 1024) return invalid("jarfile must be a nonempty JAR no larger than 100 MiB");
				const upload = new FormData();
				upload.set("jarfile", jar, jar.name);
				const result = await upstream(cluster, "/jars/upload", { method: "POST", body: upload });
				const jarId = String(result.filename).split("/").at(-1);
				if (!jarId || !/^[\w.-]+\.jar$/.test(jarId)) throw new Error("Flink did not return a jar ID");
				await kvSet(jars, `${cluster.rid}:${jarId}`, { clusterRid: cluster.rid, jarId, name: jar.name, size: jar.size });
				return json({ jarId }, 201);
			}
			if (action === "jobs" && method === "GET") {
				const values = await list<Job>(jobs, cluster.rid);
				return json({ values: await Promise.all(values.map(async (job) => ({ ...job, state: (await upstream(cluster, `/jobs/${job.jobId}`)).state }))) });
			}
			if (action === "jobs" && method === "POST") {
				const input = await body();
				if (typeof input?.jarId !== "string" || !(await kvGet(jars, `${cluster.rid}:${input.jarId}`))) return invalid("upload a jar to this cluster first");
				if (input.parallelism !== undefined && (!Number.isInteger(input.parallelism) || input.parallelism < 1 || input.parallelism > 1024)) return invalid("parallelism must be an integer between 1 and 1024");
				if (input.programArgsList !== undefined && (!Array.isArray(input.programArgsList) || !input.programArgsList.every((arg: unknown) => typeof arg === "string"))) return invalid("programArgsList must contain strings");
				const run = await upstream(cluster, `/jars/${encodeURIComponent(input.jarId)}/run`, jsonRequest({ entryClass: input.entryClass, parallelism: input.parallelism ?? 1, programArgsList: input.programArgsList ?? [], savepointPath: input.savepointPath }));
				if (typeof run.jobid !== "string" || !/^[0-9a-f]{32}$/.test(run.jobid)) throw new Error("Flink did not return a job ID");
				const job: Job = { clusterRid: cluster.rid, jobId: run.jobid, jarId: input.jarId, submittedAt: new Date().toISOString(), submittedBy: currentUser().id };
				await kvSet(jobs, `${cluster.rid}:${job.jobId}`, job);
				return json(job, 201);
			}
			const jobMatch = /^jobs\/([0-9a-f]{32})(?:\/(cancel|savepoints)(?:\/([0-9a-f]{32}))?)?$/.exec(action);
			if (!jobMatch) return undefined;
			const jobId = jobMatch[1];
			const key = `${cluster.rid}:${jobId}`;
			const job = await kvGet<Job>(jobs, key);
			if (!job) return missing();
			if (!jobMatch[2] && method === "GET") {
				const detail = await upstream(cluster, `/jobs/${jobId}`);
				await kvSet(jobs, key, { ...job, state: detail.state });
				return json({ ...job, ...detail });
			}
			if (jobMatch[2] === "cancel" && method === "POST") {
				await upstream(cluster, `/jobs/${jobId}?mode=cancel`, { method: "PATCH" });
				return json({ jobId, cancellationRequested: true }, 202);
			}
			if (jobMatch[2] === "savepoints" && !jobMatch[3] && method === "POST") {
				const input = await body();
				if (typeof input?.targetDirectory !== "string" || !input.targetDirectory) return invalid("targetDirectory is required");
				return json(await upstream(cluster, `/jobs/${jobId}/savepoints`, jsonRequest({ "target-directory": input.targetDirectory, "cancel-job": false })), 202);
			}
			if (jobMatch[2] === "savepoints" && jobMatch[3] && method === "GET") return json(await upstream(cluster, `/jobs/${jobId}/savepoints/${jobMatch[3]}`));
			return undefined;
		} catch (error) {
			return json({ errorCode: "INTERNAL", errorName: "Default:Internal", parameters: { message: error instanceof Error ? error.message : String(error) } }, 502);
		}
	},
} satisfies Service;
