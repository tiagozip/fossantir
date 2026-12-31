import { kvGet, kvSet } from "../db";
import { type Handler, json } from "../router";
import { funnelMaintenance } from "../services/objects-data-funnel";
import { assertAccess, isAdminCaller, requireWrite } from "./access";
import { invalidArgument, permissionDenied, resourceNotFound } from "./conjure";
import { flush, transactions } from "./store";

const defaults = "funnel-storage-defaults";
const assignments = "funnel-storage-assignments";
const storageFor = async (rid: string) => (await kvGet<string>(assignments, rid)) ?? "ALTA";
const paths = new Set([
	"abort-transactions",
	"cancel-scroll",
	"debug-packet",
	"migrate-ontology-storage-system",
	"migrate-ontology-storage-system/dry-run",
	"migrate-storage-system",
	"rebuild-changelog",
	"replace-pipeline",
	"update-default-ontology-storage-system",
]);
const prefixes = [
	"/ai-fde/api/maintenance/",
	"/objects-data-funnel/api/maintenance/",
];
const migrationTargets: Record<string, string> = {
	migrateToAlta: "ALTA",
	migrateToFoundationDb: "FOUNDATION_DB",
	migrateOntologyToAlta: "ALTA",
	migrateOntologyToFoundationDb: "FOUNDATION_DB",
};
const requestOf = (value?: Record<string, unknown> | null) => {
	const type = String(value?.type);
	const storageSystem = migrationTargets[type];
	return storageSystem
		? { ...(value?.[type] as object | undefined), storageSystem }
		: (value ?? {});
};

export const aiFdeMaintenance: Handler = async ({ path, method, body }) => {
	const prefix = prefixes.find((item) => path.startsWith(item));
	if (!prefix) return undefined;
	const rest = path.slice(prefix.length);
	if (
		method === "GET" &&
		rest.startsWith("get-default-ontology-storage-system/")
	) {
		const ontologyRid = decodeURIComponent(
			rest.slice("get-default-ontology-storage-system/".length),
		);
		return json((await kvGet<string>(defaults, ontologyRid)) ?? "ALTA");
	}
	if (method !== "POST" || !paths.has(rest)) return undefined;
	const input: Record<string, unknown> = requestOf(await body());
	if (rest === "update-default-ontology-storage-system") {
		if (
			typeof input.ontologyRid !== "string" ||
			typeof input.storageSystem !== "string" ||
			!input.storageSystem
		)
			return invalidArgument();
		if (!isAdminCaller()) return permissionDenied();
		await kvSet(defaults, input.ontologyRid, input.storageSystem);
		return json(null);
	}
	if (rest === "cancel-scroll") {
		if (typeof input.scrollId !== "string") return invalidArgument();
		const canceled = await funnelMaintenance.cancelSnapshot(input.scrollId);
		return json({ canceled });
	}
	const requested: unknown[] =
		rest === "migrate-storage-system" && Array.isArray(input.objectTypeRids)
			? input.objectTypeRids
			: [input.objectTypeRid];
	const selected = requested.map((rid) =>
		typeof rid === "string" ? funnelMaintenance.defOf(rid) : undefined,
	);
	const [def] = selected;
	const ontologyMigration = rest.startsWith("migrate-ontology-storage-system");
	const missing = selected.findIndex((item) => !item);
	if (!ontologyMigration && (!def || missing >= 0))
		return resourceNotFound("Default:NotFound", {
			objectTypeRid: requested[Math.max(missing, 0)],
		});
	if (ontologyMigration && typeof input.ontologyRid !== "string")
		return invalidArgument();
	const types = selected.flatMap((item) => item ?? []);
	for (const type of types) {
		if (rest === "debug-packet") await assertAccess(type.datasetRid);
		else await requireWrite(type.datasetRid);
	}
	if (rest === "abort-transactions" && def) {
		const open = transactions.filter(
			(txn) => txn.datasetRid === def.datasetRid && txn.status === "OPEN",
		);
		for (const txn of open) {
			txn.status = "ABORTED";
			txn.closedAt = new Date().toISOString();
		}
		await flush();
		return json({ abortedTransactionRids: open.map((txn) => txn.rid) });
	}
	if (rest === "debug-packet" && def) {
		return json({
			diagnostic: {
				objectTypeRid: def.rid,
				datasetRid: def.datasetRid,
				status: funnelMaintenance.statusOf(def),
				storageSystem: await storageFor(def.rid),
				transactions: transactions.filter(
					(txn) => txn.datasetRid === def.datasetRid,
				),
				indexedKeys: await funnelMaintenance.hashCount(def),
			},
		});
	}
	if ((rest === "replace-pipeline" || rest === "rebuild-changelog") && def) {
		const status =
			rest === "replace-pipeline"
				? await funnelMaintenance.reindex(def)
				: await funnelMaintenance.replay(def);
		return json({ status });
	}
	const target = input.targetStorageSystem ?? input.storageSystem;
	if (typeof target !== "string" || !target.trim()) return invalidArgument();
	const defs = ontologyMigration ? funnelMaintenance.typeDefs() : types;
	const dryRun = rest.endsWith("/dry-run");
	if (ontologyMigration) {
		for (const type of defs) {
			if (dryRun) await assertAccess(type.datasetRid);
			else await requireWrite(type.datasetRid);
		}
	}
	const changes = await Promise.all(
		defs.map(async (type) => ({
			objectTypeRid: type.rid,
			from: await storageFor(type.rid),
			to: target,
			indexedKeys: await funnelMaintenance.hashCount(type),
		})),
	);
	if (dryRun)
		return json({
			changes,
			dryRun,
			ridToUid: Object.fromEntries(defs.map((type) => [type.rid, [type.id]])),
			uidToEligibility: Object.fromEntries(
				defs.map((type) => [type.id, { errors: [] }]),
			),
		});
	for (const type of defs) {
		await funnelMaintenance.reindex(type);
		await kvSet(assignments, type.rid, target);
	}
	if (ontologyMigration) await kvSet(defaults, input.ontologyRid, target);
	return json({ changes, dryRun: false });
};
