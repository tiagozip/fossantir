import { kvGet, kvSet, migrate, pg } from "../db";
import { assertAccess, authorize, READ, WRITE } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { buildGeotimeIndex, readObservations, record, text } from "../lib/geotime-index";
import { byRid, schemaOf } from "../lib/store";
import { latestRecords, loadStreams, streamByView } from "../lib/streams";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api";
const supported = new Set([
	"GET /debug/cache/observations", "PUT /debug/reprocess", "PUT /debug/delete-orphaned-indices",
	"PUT /debug/trace", "PUT /debug/security", "PUT /debug/access-to-tracks",
	"DELETE /debug/integration", "PUT /debug/securityMetricsReport/trigger",
	"PUT /debug/specs", "PUT /debug/resolve/observation-spec", "PUT /debug/resolve/source-system-spec", "PUT /debug/alert-criterion/list",
	"PUT /debug/integrations/active", "PUT /debug/v2/integrations/active", "PUT /debug/integrations/locked",
	"PUT /debug/v2/integrations/locked", "PUT /debug/integration/unquarantine", "PUT /debug/subscriptions/loadFeeds",
	"PUT /debug/editFeeds", "PUT /debug/flink-jobs/resubmit", "PUT /debug/migration/legacy-geotracker-feed-reaper/reset",
]);
const list = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : typeof value === "string" ? [value] : [];
type Reaper = { generation: number; resetAt: string; pendingDatasources: string[] };

export default {
	name: "geotime-debug",
	prefix,
	handle: async ({ path, method, body, url }) => {
		const rest = path.slice(prefix.length);
		const consume = method === "GET" && /^\/debug\/consume\/([^/]+)$/.exec(rest);
		const schema = method === "GET" && /^\/debug\/schema\/([^/]+)\/([^/]+)\/([^/]+)$/.exec(rest);
		const history = method === "PUT" && /^\/debug\/spec\/history\/([^/]+)$/.exec(rest);
		if (!supported.has(`${method} ${rest}`) && !consume && !schema && !history) return undefined;
		if (!currentUser().isAdmin) return permissionDenied();
		await migrate();
		if (consume) {
			await loadStreams();
			const topic = decodeURIComponent(consume[1]);
			const stream = streamByView(topic);
			if (!stream) return resourceNotFound("Default:NotFound", { topic });
			await assertAccess(stream.datasetRid, READ);
			const count = Number(url.searchParams.get("messages") ?? 100);
			if (!Number.isInteger(count) || count < 1 || count > 1000) return invalidArgument();
			return json({ topic, messages: latestRecords(topic, count) });
		}
		if (schema) {
			const datasetRid = decodeURIComponent(schema[1]);
			const branch = decodeURIComponent(schema[2]);
			const specId = decodeURIComponent(schema[3]);
			const [registration] = await pg`select datasource_rid from geotime_datasources where dataset_rid = ${datasetRid} and branch = ${branch} and coalesce(configuration->>'observationSpecId', datasource_rid) = ${specId} limit 1`;
			if (!registration) return resourceNotFound("Default:NotFound", { datasetRid, branch, specId });
			const found = schemaOf(datasetRid, branch);
			if (!found) return resourceNotFound("Default:NotFound", { datasetRid, branch });
			await assertAccess(datasetRid, READ);
			return json({ datasetRid, branch, specId, fields: found.fields });
		}
		if (history) {
			const id = decodeURIComponent(history[1]);
			const changes = await pg`select revision, datasource_rid, integration_rid, dataset_rid, branch, configuration, changed_at, deleted from geotime_spec_history where datasource_rid = ${id} or integration_rid = ${id} order by revision`;
			if (!changes.length) return resourceNotFound("Default:NotFound", { id });
			return json({ changes });
		}
		if (rest === "/debug/cache/observations") {
			const datasources = await pg`select datasource_rid as "datasourceRid", built_at as "builtAt", jsonb_array_length(observations) as "observationCount" from geotime_datasources order by datasource_rid`;
			return json({ datasources });
		}
		const rows = await pg`select datasource_rid, dataset_rid, integration_rid, branch, configuration, built_at from geotime_datasources order by datasource_rid`;
		if (rest === "/debug/delete-orphaned-indices") {
			const deleted = [];
			for (const row of rows) {
				if (byRid(row.dataset_rid)) continue;
				await pg`delete from geotime_datasources where datasource_rid = ${row.datasource_rid}`;
				deleted.push(row.datasource_rid);
			}
			return json({ deleted });
		}
		if (rest === "/debug/reprocess") {
			const rebuilt = [];
			for (const row of rows) {
				if (!byRid(row.dataset_rid)) continue;
				const result = await buildGeotimeIndex(row);
				rebuilt.push({ datasourceRid: row.datasource_rid, observationCount: result.observations.length, trackCount: result.trackCount });
			}
			return json({ rebuilt });
		}
		if (rest === "/debug/securityMetricsReport/trigger") {
			const report = { datasourceCount: rows.length, orphanCount: rows.filter((row) => !byRid(row.dataset_rid)).length, builtCount: rows.filter((row) => row.built_at).length, generatedAt: new Date().toISOString() };
			await kvSet("geotime-debug", "security-metrics", report);
			return json(report);
		}
		if (rest === "/debug/migration/legacy-geotracker-feed-reaper/reset") {
			const previous = await kvGet<Reaper>("geotime-debug", "legacy-geotracker-feed-reaper");
			const next: Reaper = {
				generation: (previous?.generation ?? 0) + 1,
				resetAt: new Date().toISOString(),
				pendingDatasources: rows.filter((row) => list(row.configuration?.feeds).length).map((row) => row.datasource_rid),
			};
			await kvSet("geotime-debug", "legacy-geotracker-feed-reaper", next);
			return json({ ...next, previousResetAt: previous?.resetAt ?? null });
		}
		const input = record(await body());
		if (rest === "/debug/flink-jobs/resubmit") {
			const datasources = [...list(input.datasourceRids), ...list(input.datasourceRid)];
			const integrations = [...list(input.integrationRids), ...list(input.integrationRid)];
			const targets = datasources.length || integrations.length ? rows.filter((row) => datasources.includes(row.datasource_rid) || integrations.includes(row.integration_rid)) : rows;
			if ((datasources.length || integrations.length) && !targets.length) return resourceNotFound("Default:NotFound", { datasourceRids: datasources, integrationRids: integrations });
			const jobs = [];
			for (const row of targets) {
				await assertAccess(row.dataset_rid, WRITE);
				const failed = !byRid(row.dataset_rid) ? "dataset not found" : row.configuration?.locked || row.configuration?.quarantined ? "integration is locked" : null;
				const observationCount = failed ? 0 : (await buildGeotimeIndex(row)).observations.length;
				const state = failed ? "FAILED" : "COMPLETED";
				const [job] = await pg`insert into geotime_flink_jobs (datasource_rid, job_id, attempts, state, observation_count, error) values (${row.datasource_rid}, ${crypto.randomUUID()}, 1, ${state}, ${observationCount}, ${failed}) on conflict (datasource_rid) do update set job_id = excluded.job_id, attempts = geotime_flink_jobs.attempts + 1, state = excluded.state, observation_count = excluded.observation_count, error = excluded.error, submitted_at = now() returning job_id, attempts, state, observation_count, error`;
				jobs.push({ datasourceRid: row.datasource_rid, jobId: job.job_id, attempts: job.attempts, state: job.state, observationCount: job.observation_count, ...(job.error ? { error: job.error } : {}) });
			}
			return json({ jobs });
		}
		if (rest === "/debug/specs") return json({ specs: rows.map((row) => ({ datasourceRid: row.datasource_rid, datasetRid: row.dataset_rid, fields: schemaOf(row.dataset_rid, row.branch)?.fields ?? [], configuration: row.configuration })) });
		if (rest === "/debug/integrations/active" || rest === "/debug/v2/integrations/active") return json({ integrations: rows.filter((row) => !row.configuration?.locked && !row.configuration?.quarantined).map((row) => row.integration_rid ?? row.datasource_rid) });
		if (rest === "/debug/integrations/locked" || rest === "/debug/v2/integrations/locked") return json({ integrations: rows.filter((row) => row.configuration?.locked || row.configuration?.quarantined).map((row) => row.integration_rid ?? row.datasource_rid) });
		if (rest === "/debug/alert-criterion/list") {
			const matches = rows.filter((row) => !input.integrationRid || row.integration_rid === input.integrationRid);
			return json({ criteria: matches.flatMap((row) => Array.isArray(row.configuration?.alertCriteria) ? row.configuration.alertCriteria.map((criterion: unknown) => ({ datasourceRid: row.datasource_rid, criterion })) : []) });
		}
		if (rest === "/debug/resolve/observation-spec" || rest === "/debug/resolve/source-system-spec") {
			const observation = rest === "/debug/resolve/observation-spec";
			const specs = rows.flatMap((row) => {
				const fallback = observation ? row.datasource_rid : row.dataset_rid;
				const specId = row.configuration[observation ? "observationSpecId" : "sourceSystemSpecId"] ?? fallback;
				const safeId = row.configuration[observation ? "safeObservationSpecId" : "safeSourceSystemSpecId"] ?? specId;
				if (safeId !== input.safeId) return [];
				return [{ safeId, specId, datasetRid: row.dataset_rid, branch: row.branch }];
			});
			if (!specs.length) return resourceNotFound("Default:NotFound", { safeId: input.safeId });
			return json({ specs });
		}
		const selected = rows.filter((row) => input.datasourceRid ? row.datasource_rid === input.datasourceRid : input.integrationRid ? row.integration_rid === input.integrationRid : false);
		if (!selected.length) return resourceNotFound("Default:NotFound", { datasourceRid: input.datasourceRid, integrationRid: input.integrationRid });
		if (rest === "/debug/integration/unquarantine") {
			for (const row of selected) {
				await assertAccess(row.dataset_rid, WRITE);
				await pg`update geotime_datasources set configuration = configuration - 'locked' - 'quarantined' where datasource_rid = ${row.datasource_rid}`;
			}
			return json({ unquarantined: selected.map((row) => row.datasource_rid) });
		}
		if (rest === "/debug/subscriptions/loadFeeds") return json({ feeds: selected.map((row) => ({ datasourceRid: row.datasource_rid, feeds: row.configuration?.feeds ?? [] })) });
		if (rest === "/debug/editFeeds") {
			if (!Array.isArray(input.feeds)) return invalidArgument("Default:InvalidArgument", { message: "feeds must be an array" });
			for (const row of selected) {
				await assertAccess(row.dataset_rid, WRITE);
				await pg`update geotime_datasources set configuration = configuration || ${{ feeds: input.feeds }} where datasource_rid = ${row.datasource_rid}`;
			}
			return json({ updated: selected.map((row) => row.datasource_rid) });
		}
		if (rest === "/debug/integration") {
			for (const row of selected) {
				await assertAccess(row.dataset_rid, WRITE);
				await pg`delete from geotime_datasources where datasource_rid = ${row.datasource_rid}`;
			}
			return json({ deleted: selected.map((row) => row.datasource_rid) });
		}
		if (rest === "/debug/security") return json({ decisions: await Promise.all(selected.map(async (row) => ({ datasourceRid: row.datasource_rid, ...await authorize(row.dataset_rid, READ) }))) });
		if (rest === "/debug/trace" && !text(input.trackId)) return invalidArgument("Default:InvalidArgument", { message: "trackId is required" });
		if (rest === "/debug/access-to-tracks") {
			const access = new Map<string, boolean>();
			const tracks = Array.isArray(input.tracks) ? new Set(input.tracks) : undefined;
			for (const row of selected) {
				const decision = await authorize(row.dataset_rid, READ);
				if (!decision.allowed) {
					for (const track of tracks ?? []) if (typeof track === "string") access.set(track, false);
					continue;
				}
				const points = await readObservations(row.dataset_rid, row.branch, record(row.configuration));
				for (const p of points) if (!tracks || tracks.has(p.trackId)) access.set(p.trackId, true);
			}
			return json({ access: Object.fromEntries(access) });
		}
		if (rest !== "/debug/trace") return undefined;
		const observations = [];
		for (const row of selected) {
			await assertAccess(row.dataset_rid, READ);
			const points = await readObservations(row.dataset_rid, row.branch, record(row.configuration));
			observations.push(...points.filter((p) => p.trackId === input.trackId));
		}
		return json({ observations });
	},
} satisfies Service;
