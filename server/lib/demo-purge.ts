import { rmSync } from "node:fs";
import { join } from "node:path";
import { kvGet, kvSet, pg } from "../db";
import { demoSeed } from "../db/seed";
import { runDemoPurgeHooks } from "./demo-data";
import { airlineDatasetRids, airlineFolderRid, demoActionApiName, demoAnalysisRid, demoLinkTypes } from "./demo-seed";
import { customActionTypes, modifyOntology } from "./ontology-changes";
import { extraSeedFiles, extraSeedFolderRid, extraSeedMediaSetRid } from "./seed-extra";
import {
	branches,
	connections,
	dataDir,
	fileLocation,
	files,
	flush,
	linkTypeDefs,
	resources,
	schemas,
	transactions,
} from "./store";
import { taskingDatasetRids, taskingFolderRid } from "./tasking-seed";

const sapFolderRid = "ri.compass.main.folder.sap-erp-tables";
const sapSourceRid = "ri.magritte.main.source.sap-erp";
const rootRids = new Set(["ri.compass.main.folder.0", "ri.compass.main.folder.home"]);
const airlineApps = new Set(["Delay analysis", "Ops control center", "Fleet network"]);

const staticRids = [
	"ri.stemma.main.repository.demo-transforms",
	"ri.aip-agents.main.skill.flights-ops-briefing",
	"ri.aip-assist.main.walkthrough.welcome",
	"ri.fusion.main.document.welcome",
	"ri.notepad.main.notepad.welcome",
	"ri.report.main.report.00000000-0000-4000-8000-000000000001",
	"ri.report.main.report.00000000-0000-4000-8000-000000000002",
	"ri.gps.main.restricted-view.flights",
	"ri.third-party-applications.main.application.ontology-mcp-app",
	"ri.third-party-applications.main.application.demo-app",
	"ri.third-party-applications.main.application.ops-copilot-app",
	"ri.mcp.main.ontology-mcp.flight-ops-mcp",
	"ri.mcp.main.ontology-mcp.demo-app-mcp",
	"ri.stemma.main.repository.repo-airline",
	"ri.models.main.model.demo",
	"ri.solution-design.main.diagram.00000000-0000-4000-8000-000000000001",
	"ri.solution-design.main.diagram.00000000-0000-4000-8000-000000000002",
	"ri.solution-design.main.diagram.default",
	extraSeedMediaSetRid,
	sapSourceRid,
	demoAnalysisRid,
];

const seedChannels = new Map([
	["Private Update Channel", "Weekly project updates"],
	["General", "Announcements and everyday discussion"],
	["Facilities", "Office moves, rooms and equipment"],
	["Logistics", "Deliveries and supplier schedules"],
]);

type KvEdit = { namespace: string; key: string; edit: (value: Record<string, unknown>) => number };

const dropKeys = (target: unknown, keys: string[]) => {
	if (!target || typeof target !== "object") return 0;
	const record = target as Record<string, unknown>;
	let removed = 0;
	for (const key of keys)
		if (key in record) {
			delete record[key];
			removed++;
		}
	return removed;
};

const dropEntries = (value: Record<string, unknown>, keys: string[]) => {
	if (!Array.isArray(value.entries)) return dropKeys(value, keys);
	const kept = (value.entries as [string, unknown][]).filter(([key]) => !keys.includes(key));
	const removed = value.entries.length - kept.length;
	value.entries = kept;
	return removed;
};

const filterArray = (list: unknown, drop: (item: Record<string, unknown>) => boolean) => {
	if (!Array.isArray(list)) return { kept: list, removed: 0 };
	const kept = list.filter((item) => !drop(item as Record<string, unknown>));
	return { kept, removed: list.length - kept.length };
};

const kvEdits: KvEdit[] = [
	{ namespace: "aip-agents", key: "skills", edit: (v) => dropKeys(v, ["ri.aip-agents.main.skill.flights-ops-briefing"]) },
	{
		namespace: "aip-assist",
		key: "walkthroughs",
		edit: (v) => dropKeys(v.definitions, ["ri.aip-assist.main.walkthrough.welcome"]) + dropKeys(v.metrics, ["ri.aip-assist.main.walkthrough.welcome"]),
	},
	{
		namespace: "issues",
		key: "state",
		edit: (v) => {
			const seeded = ["ri.issues.main.issue.seed-1", "ri.issues.main.issue.seed-2"];
			const removed = dropKeys(v.issues, seeded);
			dropKeys(v.records, seeded);
			return removed;
		},
	},
	{
		namespace: "interventions",
		key: "state",
		edit: (v) => {
			const seeded = ["python-39-upgrade", "legacy-egress-tls", "osv2-migration"].map((x) => `ri.interventions.main.intervention.${x}`);
			const { kept, removed } = filterArray(v.interventions, (item) => seeded.includes(String(item.rid)));
			v.interventions = kept;
			return removed;
		},
	},
	{ namespace: "models-registry", key: "models", edit: (v) => dropEntries(v, ["ri.models.main.model.demo"]) },
	{
		namespace: "models-registry",
		key: "versions",
		edit: (v) => {
			const entries = Array.isArray(v.entries) ? (v.entries as [string, { modelRid?: string }][]) : Object.entries(v as Record<string, { modelRid?: string }>);
			return dropEntries(
				v,
				entries.filter(([, version]) => version?.modelRid === "ri.models.main.model.demo").map(([key]) => key),
			);
		},
	},
	{ namespace: "row-level-policy-service", key: "restricted-views", edit: (v) => dropEntries(v, ["ri.gps.main.restricted-view.flights"]) },
	{
		namespace: "solution-design",
		key: "state",
		edit: (v) =>
			dropKeys(v.diagrams, staticRids.filter((rid) => rid.includes("solution-design"))) +
			dropKeys(v.patterns, ["alerting-pipeline", "ontology-data-pipeline", "aip-operational-workflow"].map((x) => `ri.solution-design.main.pattern.${x}`)),
	},
];

const listEdits: { namespace: string; key: string; drop: (item: Record<string, unknown>) => boolean }[] = [
	{ namespace: "report", key: "reports", drop: (item) => staticRids.includes(String(item.rid)) },
	{ namespace: "scheduler", key: "runs", drop: (item) => item.rid === "ri.scheduler.main.run.demo-products-seed" },
];

const rowKeys = [
	{ namespace: "fusion", key: "ri.fusion.main.document.welcome" },
	{ namespace: "notepad", key: "ri.notepad.main.notepad.welcome" },
	{ namespace: "mio", key: extraSeedMediaSetRid },
];

const removeWhere = <T>(list: T[], drop: (item: T) => boolean) => {
	let removed = 0;
	for (let index = list.length - 1; index >= 0; index--)
		if (drop(list[index])) {
			list.splice(index, 1);
			removed++;
		}
	return removed;
};

export type PurgeCounts = Record<string, number>;

export const purgeDemoData = async ({ dryRun = false } = {}): Promise<PurgeCounts> => {
	const seed = demoSeed();
	const datasetRids = new Set([
		...seed.resources.filter((r) => r.type === "dataset").map((r) => r.rid),
		...extraSeedFiles().map((f) => f.datasetRid),
		...taskingDatasetRids(),
		...airlineDatasetRids(),
		...resources.filter((r) => r.parent === sapFolderRid && r.rid.startsWith("ri.foundry.main.dataset.sap-")).map((r) => r.rid),
	]);
	const containers = new Set([
		...seed.resources.filter((r) => r.type !== "dataset" && (r.type === "compass-folder" || r.type === "compass-project")).map((r) => r.rid),
		extraSeedFolderRid,
		taskingFolderRid,
		airlineFolderRid,
		sapFolderRid,
	]);
	for (const rid of rootRids) containers.delete(rid);
	const leafRids = new Set([
		...seed.resources.filter((r) => !containers.has(r.rid) && !rootRids.has(r.rid)).map((r) => r.rid),
		...datasetRids,
		...staticRids,
		...resources.filter((r) => r.parent === airlineFolderRid && airlineApps.has(r.name)).map((r) => r.rid),
	]);

	const counts: PurgeCounts = {};
	const add = (kind: string, n: number) => {
		if (n) counts[kind] = (counts[kind] ?? 0) + n;
	};

	const gone = (rid: string) => leafRids.has(rid);
	add("resources", resources.filter((r) => gone(r.rid)).length);
	add("datasets", resources.filter((r) => datasetRids.has(r.rid)).length);
	const seededFiles = files.filter((f) => datasetRids.has(f.datasetRid));
	add("dataset files", seededFiles.length);
	add("transactions", transactions.filter((t) => datasetRids.has(t.datasetRid)).length);
	add("branches", branches.filter((b) => datasetRids.has(b.datasetRid)).length);
	add("schemas", schemas.filter((s) => datasetRids.has(s.datasetRid)).length);
	const linkIds = new Set([...seed.linkTypes, ...demoLinkTypes].map((l) => l.id));
	add("link types", linkTypeDefs.filter((l) => linkIds.has(l.id)).length);
	add("connections", connections.filter((c) => c.rid === sapSourceRid).length);
	const actionRids = (customActionTypes() as { metadata?: { apiName?: string; rid?: string } }[])
		.filter((x) => x.metadata?.apiName === demoActionApiName)
		.map((x) => String(x.metadata?.rid));
	add("ontology action types", actionRids.length);

	const removableContainers = new Set<string>();
	let changed = true;
	while (changed) {
		changed = false;
		for (const rid of containers) {
			if (removableContainers.has(rid) || !resources.some((r) => r.rid === rid)) continue;
			if (resources.every((r) => r.parent !== rid || gone(r.rid) || removableContainers.has(r.rid))) {
				removableContainers.add(rid);
				changed = true;
			}
		}
	}
	add("folders", removableContainers.size);

	const kvChanges: { namespace: string; key: string; value: unknown }[] = [];
	for (const { namespace, key, edit } of kvEdits) {
		const value = await kvGet<Record<string, unknown>>(namespace, key);
		if (!value) continue;
		const removed = edit(value);
		if (!removed) continue;
		add("kv entries", removed);
		kvChanges.push({ namespace, key, value });
	}
	for (const { namespace, key, drop } of listEdits) {
		const value = await kvGet<unknown[]>(namespace, key);
		const { kept, removed } = filterArray(value, drop);
		if (!removed) continue;
		add("kv entries", removed);
		kvChanges.push({ namespace, key, value: kept });
	}
	const kvRows = [];
	for (const row of rowKeys) if (await kvGet(row.namespace, row.key)) kvRows.push(row);
	add("kv entries", kvRows.length);

	const channels = (await pg`select id, data from gotham_items where kind = 'channels'`) as { id: string; data: Record<string, unknown> }[];
	const busy = new Set(
		((await pg`select distinct data ->> 'channel' as channel from gotham_items where kind = 'messages'`) as { channel: string }[]).map((x) => x.channel),
	);
	const seededChannels = channels.filter((c) => seedChannels.get(String(c.data.name)) === c.data.topic && !busy.has(c.id));
	const boards = (await pg`select id, data from gotham_items where kind = 'boards'`) as { id: string; data: Record<string, unknown> }[];
	const seededBoards = boards.filter((b) => {
		const cards = Array.isArray(b.data.cards) ? (b.data.cards as { log?: unknown[]; events?: unknown[]; assignee?: string; type?: string }[]) : [];
		return (
			b.data.name === "Investigations collection" &&
			cards.length > 0 &&
			cards.every((c) => (c.log?.length ?? 0) <= 1 && !c.events?.length && !c.assignee && String(c.type).startsWith("inv_"))
		);
	});
	add("gotham items", seededChannels.length + seededBoards.length);

	if (dryRun) return counts;

	for (const rid of actionRids) await modifyOntology({ actionTypesToDelete: [rid] });
	for (const file of seededFiles) rmSync(join(dataDir, file.location ?? fileLocation(file)), { force: true });
	removeWhere(files, (f) => datasetRids.has(f.datasetRid));
	removeWhere(transactions, (t) => datasetRids.has(t.datasetRid));
	removeWhere(branches, (b) => datasetRids.has(b.datasetRid));
	removeWhere(schemas, (s) => datasetRids.has(s.datasetRid));
	removeWhere(linkTypeDefs, (l) => linkIds.has(l.id));
	removeWhere(connections, (c) => c.rid === sapSourceRid);
	const boardRids = new Set(seededBoards.map((b) => b.id));
	removeWhere(resources, (r) => gone(r.rid) || removableContainers.has(r.rid) || boardRids.has(r.rid));
	for (const { namespace, key, value } of kvChanges) await kvSet(namespace, key, value);
	for (const { namespace, key } of kvRows) await pg`delete from kv where namespace = ${namespace} and key = ${key}`;
	for (const { id } of [...seededChannels, ...seededBoards]) await pg`delete from gotham_items where kind in ('channels', 'boards') and id = ${id}`;
	await runDemoPurgeHooks();
	await flush();
	return counts;
};
