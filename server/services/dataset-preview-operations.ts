import { kvGet, kvSet } from "../db";
import { authorize, READ } from "../lib/access";
import { permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { guardView } from "../lib/rlp-eval";
import { execute } from "../query/executor";
import { limit, scan } from "../query/plan";
import { type Ctx, json, type Service } from "../router";
import { handleDatasetPreviewSyncOrAsync } from "./dataset-preview";
import { restrictedViewInfo } from "./row-level-policy-service-api";

const prefix = "/contour/api/dataset-preview";
type Job = { datasetRid?: string; branchId: string; restrictedViewRid?: string; endTransactionRid?: string; bytesSizeLimit?: string; ownerId: string };
const missing = (id: string) => resourceNotFound("DatasetPreview:PreviewNotFound", { id });

const preview = async (job: Job, url: URL) => {
	const target = job.restrictedViewRid ?? job.datasetRid ?? "";
	if (target && !(await authorize(target, READ)).allowed) return permissionDenied("DatasetPreview:PermissionDenied");
	const query = new URL(url);
	if (job.endTransactionRid) query.searchParams.set("endTransactionRid", job.endTransactionRid);
	if (job.bytesSizeLimit && !query.searchParams.has("bytesSizeLimit"))
		query.searchParams.set("bytesSizeLimit", job.bytesSizeLimit);
	if (!job.restrictedViewRid) return handleDatasetPreviewSyncOrAsync(job.datasetRid ?? "", job.branchId, query);
	const info = restrictedViewInfo(job.restrictedViewRid);
	if (!info) return missing(job.restrictedViewRid);
	const result = await execute(guardView(limit(scan(info.datasetRid, undefined, info.branchId), 1000), job.restrictedViewRid, info.datasetRid));
	const requested = Number(query.searchParams.get("bytesSizeLimit"));
	const budget = requested > 0 ? requested : 10 * 1024 * 1024;
	const rows: unknown[][] = [];
	let bytes = 0;
	for (const row of result.rows) {
		const size = Buffer.byteLength(JSON.stringify(row));
		if (bytes + size > budget) break;
		rows.push(row);
		bytes += size;
	}
	return json({ type: "success", success: { rows, foundryFields: result.columns.map((field) => ({ ...field, type: field.type.toUpperCase(), customMetadata: {} })), isTruncated: rows.length < result.rows.length || result.rows.length === 1000 } });
};

const handle = async ({ path, method, url }: Ctx) => {
	if (method !== "GET") return undefined;
	const rest = path.slice(prefix.length);
	const poll = /^\/poll\/(?:v2\/)?([^/]+)$/.exec(rest);
	if (poll) {
		const id = decodeURIComponent(poll[1]);
		const job = await kvGet<Job>("dataset-preview-jobs", id);
		if (!job || job.ownerId !== currentUser().id) return missing(id);
		return preview(job, url);
	}
	const dataset = /^\/([^/]+)\/branches\/([^/]+)(\/async)?$/.exec(rest);
	const table = /^\/v2\/tables\/([^/]+)\/branches\/([^/]+)\/async$/.exec(rest);
	const restricted = /^\/restrictedViews\/(?:v2\/)?([^/]+)\/async$/.exec(rest);
	const matched = dataset ?? table ?? restricted;
	if (!matched) return undefined;
	const rid = decodeURIComponent(matched[1]);
	const branchId = restricted ? "master" : decodeURIComponent(matched[2]);
	const endTransactionRid = url.searchParams.get("endTransactionRid");
	const bytesSizeLimit = url.searchParams.get("bytesSizeLimit");
	const job: Job = {
		...(restricted ? { restrictedViewRid: rid } : { datasetRid: table ? rid.replace("ri.tables.main.table.", "ri.foundry.main.dataset.") : rid }),
		branchId, ownerId: currentUser().id,
		...(endTransactionRid ? { endTransactionRid } : {}),
		...(bytesSizeLimit ? { bytesSizeLimit } : {}),
	};
	const response = await preview(job, url);
	if (response.status !== 200 || dataset && !dataset[3]) return response;
	const id = crypto.randomUUID();
	await kvSet("dataset-preview-jobs", id, job);
	return json({ type: "inProgress", inProgress: { jobId: id, previewId: id, progressPercentage: 0 } });
};

export default { name: "dataset-preview-operations", prefix, handle } satisfies Service;
