import { migrate, pg, transaction } from "../db";
import { mintToken } from "../lib/auth";
import { assertAccess, authorize, READ, WRITE } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { record, text } from "../lib/geotime-index";
import { byRid } from "../lib/store";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api";
const eddiePrefix = "/eddie/api/geotime-spec";
const strings = (value: unknown) => Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
const reads = new Set(["all-target-destinations-v2", "all-target-destinations-v3", "observation-spec", "observation-spec-id", "source-system-spec-id"]);
const writes = new Set(["token-for-services", "batch/security", "source-system-spec/security", "source-system-spec/security-v2", "local-namespaces-for-remote-gothams"]);

export default {
	name: "geotime-spec-info",
	prefix: eddiePrefix,
	handle: async ({ path, method, body, url }) => {
		const base = path.startsWith(`${prefix}/geotime-spec/`) ? `${prefix}/geotime-spec` : eddiePrefix;
		if (!path.startsWith(`${base}/`)) return undefined;
		const rest = path.slice(base.length + 1);
		const pipeline = /^([^/]+)\/(all-target-destinations|should-use-mpx)$/.exec(rest);
		const observation = /^observation-spec\/([^/]+)$/.exec(rest);
		if (!(method === "GET" && (reads.has(rest) || pipeline || observation)) && !(method === "PUT" && writes.has(rest))) return undefined;
		await migrate();
		const pipelineRid = pipeline ? decodeURIComponent(pipeline[1]) : url.searchParams.get("pipelineRid") ?? "";
		if (pipelineRid) await assertAccess(pipelineRid, READ);
		const all = await pg`select * from geotime_datasources order by datasource_rid`;
		const target = url.searchParams.get("targetDestinationId") ?? "";
		const namespace = url.searchParams.get("namespaceRid") ?? "";
		const rows = [];
		for (const row of all) {
			if (!(await authorize(row.dataset_rid, READ)).allowed) continue;
			if (pipelineRid && row.configuration.pipelineRid !== pipelineRid) continue;
			if (namespace && row.configuration.namespaceRid !== namespace) continue;
			if (target && (row.configuration.targetDestinationId ?? "local") !== target) continue;
			rows.push(row);
		}
		if (pipeline?.[2] === "should-use-mpx") return json(rows.some((row) => row.configuration.shouldUseMpx === true));
		if (rest.startsWith("all-target-destinations") || pipeline?.[2] === "all-target-destinations") {
			const projects = await pg`select rid, name from resources where type = 'compass-project' order by rid`;
			const availableNamespaces = [];
			for (const project of projects) {
				if (namespace && project.rid !== namespace) continue;
				if (pipelineRid && !rows.some((row) => row.configuration.namespaceRid === project.rid)) continue;
				if ((await authorize(project.rid, WRITE)).allowed) availableNamespaces.push({ rid: project.rid, name: project.name });
			}
			const localDestination = availableNamespaces.length ? { targetDestinationId: "local", destinationName: "Local", availableNamespaces } : null;
			return json({ localDestination, remoteDestinations: [], remoteTargetsEnabled: false });
		}
		if (method === "GET" && (rest.startsWith("observation-spec") || rest === "source-system-spec-id")) {
			const schemas = await pg`select rid, namespace, value from geotime_catalog where kind = 'schema' order by rid`;
			const infos = new Map<string, unknown>();
			for (const schema of schemas) {
				if (namespace && schema.namespace !== namespace) continue;
				if (pipelineRid && !rows.some((row) => row.configuration.namespaceRid === schema.namespace)) continue;
				if (target && target !== "local") continue;
				if (!(await authorize(schema.namespace, READ)).allowed) continue;
				const spec = record(record(schema.value.schema).observationSpec);
				if (!infos.has(schema.rid)) infos.set(schema.rid, { ...spec, id: schema.rid, liveFields: spec.liveFields ?? [], staticFields: spec.staticFields ?? [] });
			}
			if (rest === "source-system-spec-id") {
				const specs = new Map(rows.map((row) => [row.configuration.sourceSystemSpecId ?? row.dataset_rid, { id: row.configuration.sourceSystemSpecId ?? row.dataset_rid, displayName: row.configuration.sourceSystemSpecDisplayName ?? byRid(row.dataset_rid)?.name, delegatedSecurityRid: row.configuration.delegatedSecurityRid ?? null }]));
				return json({ ids: [...specs.values()] });
			}
			if (observation) {
				const id = decodeURIComponent(observation[1]);
				return infos.has(id) ? json(infos.get(id)) : resourceNotFound("Default:NotFound", { observationSpecId: id });
			}
			if (rest === "observation-spec-id") return json({ ids: [...infos].map(([id, value]) => ({ id, displayName: record(value).displayName ?? id })) });
			return json({ observationSpecInfos: Object.fromEntries(infos) });
		}
		const input = record(await body());
		if (rest === "local-namespaces-for-remote-gothams") {
			const requested = strings(input.remoteGothamIds ?? input.remoteGothams);
			const allowed = new Set<string>();
			for (const row of rows) {
				const rid = text(row.configuration.namespaceRid);
				if (rid && (await authorize(rid, READ)).allowed) allowed.add(rid);
			}
			return json({ localNamespaceRids: Object.fromEntries(requested.map((remote) => [remote, [...new Set(rows.filter((row) => row.configuration.remoteGothamId === remote && allowed.has(row.configuration.namespaceRid)).map((row) => row.configuration.namespaceRid))]])) });
		}
		if (rest === "token-for-services") {
			const destination = record(input.destination);
			const destinationNamespace = text(destination.namespace ?? destination.namespaceRid ?? input.namespaceRid);
			if (!destinationNamespace) return invalidArgument();
			await assertAccess(destinationNamespace, WRITE);
			const seconds = Math.min(3600, Math.max(60, Number(input.secondsToLive) || 900));
			return json({ token: mintToken(undefined, seconds), expiresAt: new Date(Date.now() + seconds * 1000).toISOString(), services: strings(input.services) });
		}
		const updates = rest === "batch/security" ? input.updates : [input];
		if (!Array.isArray(updates) || !updates.length) return invalidArgument();
		const prepared = [];
		for (const value of updates) {
			const update = record(value);
			if (!text(update.delegatedSecurityRid)) return invalidArgument();
			const selected = rows.filter((row) => rest === "batch/security" ? row.integration_rid === update.integrationRid : (row.configuration.sourceSystemSpecId ?? row.dataset_rid) === update.sourceSystemSpecId);
			if (!selected.length) return resourceNotFound("Default:NotFound", { sourceSystemSpecId: update.sourceSystemSpecId, integrationRid: update.integrationRid });
			await assertAccess(text(update.delegatedSecurityRid), READ);
			for (const row of selected) {
				await assertAccess(row.dataset_rid, WRITE);
				prepared.push({ rid: row.datasource_rid, delegatedSecurityRid: update.delegatedSecurityRid });
			}
		}
		await transaction(async () => {
			for (const update of prepared) await pg`update geotime_datasources set configuration = configuration || ${{ delegatedSecurityRid: update.delegatedSecurityRid }} where datasource_rid = ${update.rid}`;
		});
		return json({ updated: prepared.map((update) => update.rid) });
	},
} satisfies Service;
