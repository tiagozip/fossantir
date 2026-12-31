import { deniedResponse, rawReadAllowed } from "../lib/access";
import { fileData, files, transactions } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/foundry-ml/api/metrics/indirect/v1";
const types = ["image", "bar-chart", "line-chart", "time-series-chart", "legacy-chart"];

export default {
	name: "indirect-metric-values",
	prefix,
	async handle({ path, method, body }) {
		const type = path.slice(prefix.length + 1);
		if (method !== "POST" || !types.includes(type)) return undefined;
		const request = await body();
		const reference = request?.foundryDatasetFile;
		if (!reference || ![reference.datasetRid, reference.transactionRid, reference.path].every(value => typeof value === "string")) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		const transaction = transactions.find(txn => txn.rid === reference.transactionRid && txn.datasetRid === reference.datasetRid && txn.status === "COMMITTED");
		const committed = Boolean(transaction);
		const file = committed ? files.find(file => file.datasetRid === reference.datasetRid && file.transactionRid === reference.transactionRid && file.path === reference.path) : undefined;
		if (!file) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
		if (!rawReadAllowed(reference.datasetRid, transaction?.branchId ?? "master"))
			return deniedResponse({ allowed: false, resource: reference.datasetRid, operation: "foundry:read-data", reason: "role" });
		const data = fileData(file);
		if (type === "image") return new Response(data, { headers: { "content-type": "application/octet-stream" } });
		try {
			const chart = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data));
			if (!chart || typeof chart !== "object" || Array.isArray(chart)) throw new Error("Invalid chart");
			return json(chart);
		} catch {
			return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		}
	},
} satisfies Service;
