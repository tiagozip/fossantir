import { pg, transaction } from "../db";
import { AccessDeniedError, assertAccess, READ, WRITE } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { resources, transactions } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const prefix = "/ai-fde/api/policy";
const namespace = "data-lifetime-policy";
const types = {
	fixedDeletionDatePolicy: "FIXED_DELETION_DATE",
	timeToLivePolicy: "TIME_TO_LIVE",
	latestViewOnlyPolicy: "LATEST_VIEW_ONLY",
	manualEvaluationPolicy: "MANUAL_EVALUATION",
	retentionPolicyOverride: "RETENTION_POLICY_OVERRIDE",
};
type Policy = { policyRid: string; namespaceRid: string; policyName: string; description: string; policy: Record<string, unknown> };
const invalid = (message: string) => invalidArgument("DataLifetime:InvalidArgument", { message });
const absent = (rid: string) => resourceNotFound("DataLifetime:NotFound", { rid });
const policyOf = async (rid: string) => ((await pg`select value from kv where namespace = ${namespace} and key = ${rid}`)[0]?.value as Policy | undefined);
const valid = (policy: unknown): policy is Policy["policy"] => {
	if (!policy || typeof policy !== "object" || !("type" in policy) || typeof policy.type !== "string" || !Object.hasOwn(types, policy.type)) return false;
	const payload = (policy as Policy["policy"])[policy.type];
	return !!payload && typeof payload === "object" && !Array.isArray(payload);
};

const range = (datasetRid: string, earliest: string, latest: string) => {
	const start = transactions.find((tx) => tx.datasetRid === datasetRid && tx.rid === earliest);
	const end = transactions.find((tx) => tx.datasetRid === datasetRid && tx.rid === latest);
	if (!start || !end || start.branchId !== end.branchId || start.startedAt > end.startedAt) return undefined;
	return transactions.filter((tx) => tx.datasetRid === datasetRid && tx.branchId === start.branchId && tx.startedAt >= start.startedAt && tx.startedAt <= end.startedAt).map((tx) => tx.rid);
};
const assignments = async (datasetRid: string) => pg`select key, value from kv where namespace = ${`data-lifetime-assignment:${datasetRid}`} order by key`;
const datasetPolicy = async (datasetRid: string, ids: string[] = []) => {
	const rows = await assignments(datasetRid);
	const fallback = rows.find((row) => row.key === "dataset")?.value.policyRid;
	const transactionPolicies = Object.fromEntries(ids.flatMap((id) => {
		const policyRid = rows.find((row) => row.key === id)?.value.policyRid ?? fallback;
		return policyRid ? [[id, policyRid]] : [];
	}));
	return { datasetRid, policyRids: fallback ? [fallback] : [], transactionPolicies };
};

const handle = async ({ path, method, body }: Ctx) => {
	const [action, rid = "", a, b, c, d, ...extra] = path.slice(prefix.length + 1).split("/").map(decodeURIComponent);
	if (extra.length) return undefined;
	if ((action === "available" || action === "enabled") && method === "GET" && rid === "namespace" && a && !b) {
		await assertAccess(a, READ);
		const rows = await pg`select value from kv where namespace = ${namespace} and value->>'namespaceRid' = ${a} order by value->>'policyName', key`;
		if (action === "available") return json({ policies: rows.map((row) => row.value) });
		return json({ enabledDataLifetimePolicyTypes: resources.some((resource) => resource.rid === a) || rows.length ? Object.values(types) : [] });
	}
	if (action === "get" && rid === "bulk" && method === "PUT" && !a) {
		const input = await body();
		const ids = Array.isArray(input) ? input : input?.policyRids;
		if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string") || ids.length > 500) return invalid("expected up to 500 policyRids");
		const policies = await Promise.all([...new Set<string>(ids)].map(policyOf));
		const visible = policies.filter((policy): policy is Policy => !!policy);
		for (const policy of visible) await assertAccess(policy.namespaceRid, READ);
		return json({ policies: Object.fromEntries(visible.map((policy) => [policy.policyRid, policy])) });
	}
	if (action === "create" && method === "POST" && !rid) {
		const input = await body();
		if (typeof input?.namespaceRid !== "string" || !input.namespaceRid || typeof input.policyName !== "string" || !input.policyName.trim() || !valid(input.policy)) return invalid("namespaceRid, policyName and a supported policy are required");
		await assertAccess(input.namespaceRid, WRITE);
		const policyRid = `ri.retention.main.data-lifetime-policy.${crypto.randomUUID()}`;
		const policy: Policy = { policyRid, namespaceRid: input.namespaceRid, policyName: input.policyName.trim(), description: typeof input.description === "string" ? input.description : "", policy: input.policy };
		await pg`insert into kv (namespace, key, value) values (${namespace}, ${policyRid}, ${policy})`;
		return json(policy);
	}
	if (action === "dataset" && method === "GET" && rid) {
		await assertAccess(rid, READ);
		if (!resources.some((resource) => resource.rid === rid && resource.type === "dataset")) return absent(rid);
		if (!a) return json(await datasetPolicy(rid));
		if (a === "transaction" && b && !c) {
			if (!transactions.some((tx) => tx.datasetRid === rid && tx.rid === b)) return absent(b);
			return json({ policyRid: (await datasetPolicy(rid, [b])).transactionPolicies[b] ?? null });
		}
		if (a === "earliestTransaction" && b && c === "latestTransaction" && d) {
			const ids = range(rid, b, d);
			return ids ? json(await datasetPolicy(rid, ids)) : invalid("invalid transaction range");
		}
	}
	if (action === "refresh" && method === "GET" && rid === "dataset" && a && !b) {
		await assertAccess(a, READ);
		if (!resources.some((resource) => resource.rid === a && resource.type === "dataset")) return absent(a);
		return json(await datasetPolicy(a, transactions.filter((tx) => tx.datasetRid === a).map((tx) => tx.rid)));
	}
	const policyAction = (action === "get" && method === "GET" && !a) || (action === "edit" && method === "PUT" && !a) || (action === "delete" && method === "DELETE" && !a) || ((action === "set" && method === "POST" || action === "remove" && method === "PUT") && a === "resource" && !b);
	const bulk = (action === "datasets" && rid === "policy" || action === "update" && rid === "transactions") && method === "POST" && !a;
	if ((!policyAction || !rid) && !bulk) return undefined;
	const input = method === "DELETE" || method === "GET" ? {} : await body();
	const policyRid = bulk ? input?.policyRid : rid;
	if (typeof policyRid !== "string" || !policyRid) return invalid("policyRid is required");
	return transaction(async () => {
		await pg`select key from kv where namespace = ${namespace} and key = ${policyRid} for update`;
		const policy = await policyOf(policyRid);
		if (!policy) return absent(policyRid);
		const readsPolicy = ["get", "datasets", "set", "remove", "update"].includes(action);
		await assertAccess(policy.namespaceRid, readsPolicy ? READ : WRITE);
		if (action === "get") return json(policy);
		if (action === "edit") {
			const policyName = input?.policyName ?? policy.policyName;
			const description = input?.description ?? policy.description;
			const updated = input?.policy ?? policy.policy;
			if (typeof policyName !== "string" || !policyName.trim() || typeof description !== "string" || !valid(updated)) return invalid("invalid policy update");
			const value = { ...policy, policyName: policyName.trim(), description, policy: updated };
			await pg`update kv set value = ${value} where namespace = ${namespace} and key = ${policyRid}`;
			return json(value);
		}
		if (action === "delete") {
			await pg`delete from kv where namespace like 'data-lifetime-assignment:%' and value->>'policyRid' = ${policyRid}`;
			await pg`delete from kv where namespace = ${namespace} and key = ${policyRid}`;
			return new Response(null, { status: 204 });
		}
		if (action === "datasets") {
			const rows = await pg`select distinct substring(namespace from 26) as rid from kv where namespace like 'data-lifetime-assignment:%' and key = 'dataset' and value->>'policyRid' = ${policyRid} order by rid`;
			const visible: string[] = [];
			for (const row of rows) {
				if (!resources.some((resource) => resource.rid === row.rid && resource.type === "dataset")) continue;
				if (!(await currentUserCanRead(row.rid))) continue;
				visible.push(row.rid);
			}
			const offset = Math.max(0, Math.trunc(Number(input.pageToken)) || 0);
			const limit = Math.min(250, Math.max(1, Math.trunc(Number(input.pageSize)) || 100));
			return json({ datasetRids: visible.slice(offset, offset + limit), nextPageToken: offset + limit < visible.length ? String(offset + limit) : undefined });
		}
		const datasetRid = input?.datasetRid;
		if (typeof datasetRid !== "string" || !datasetRid) return invalid("datasetRid is required");
		await assertAccess(datasetRid, WRITE);
		if (!resources.some((resource) => resource.rid === datasetRid && resource.type === "dataset")) return absent(datasetRid);
		const scope = `data-lifetime-assignment:${datasetRid}`;
		if (action === "remove") {
			await pg`delete from kv where namespace = ${scope} and key = 'dataset' and value->>'policyRid' = ${policyRid}`;
			return json({ policyRid, datasetRid });
		}
		const ids = action === "update" ? range(datasetRid, input.earliestTransactionRid, input.latestTransactionRid) : ["dataset"];
		if (!ids) return invalid("invalid transaction range");
		for (const key of ids) await pg`insert into kv (namespace, key, value) values (${scope}, ${key}, ${{ policyRid }}) on conflict (namespace, key) do update set value = excluded.value`;
		return json({ policyRid, datasetRid, ...(action === "update" ? { transactionRids: ids } : {}) });
	});
};

const currentUserCanRead = async (rid: string) => {
	if (currentUser().isAdmin) return true;
	try {
		await assertAccess(rid, READ);
		return true;
	} catch (error) {
		if (error instanceof AccessDeniedError) return false;
		throw error;
	}
};

export default { name: "data-lifetime-policy", prefix, handle } satisfies Service;
