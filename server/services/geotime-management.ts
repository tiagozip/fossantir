import { migrate, pg } from "../db";
import { assertAccess, READ, visibilityFor, WRITE } from "../lib/access";
import { invalidArgument, resourceNotFound } from "../lib/conjure";
import { branchesOf, byRid, schemaOf } from "../lib/store";
import { buildGeotimeIndex } from "../lib/geotime-index";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api";
type Data = Record<string, unknown>;
const string = (v: unknown) => typeof v === "string" ? v : "";
const list = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const get = async (rid: string) => {
	await migrate();
	return (await pg`select * from geotime_datasources where datasource_rid = ${rid}`)[0];
};
const describe = (row: Data) => ({
	datasourceRid: row.datasource_rid,
	datasetRid: row.dataset_rid,
	branch: row.branch,
	integrationRid: row.integration_rid,
});

export default {
	name: "geotime-management",
	prefix,
	handle: async ({ path, method, url, body }) => {
		const rest = path.slice(prefix.length);
		if (!rest.startsWith("/management/")) return undefined;
		await migrate();
		if (rest === "/management/register/datasource" && method === "POST") {
			const input = await body() as Data;
			const datasetRid = string(input.datasetRid ?? input.dataset);
			if (!datasetRid || byRid(datasetRid)?.type !== "dataset") return invalidArgument("Default:InvalidArgument", { message: "datasetRid must name a dataset" });
			await assertAccess(datasetRid, WRITE);
			const datasourceRid = string(input.datasourceRid) || `ri.geotime.main.datasource.${crypto.randomUUID()}`;
			const existing = await get(datasourceRid);
			if (existing) await assertAccess(existing.dataset_rid, WRITE);
			const branch = string(input.branch) || "master";
			if (!branchesOf(datasetRid).some((item) => item.id === branch)) return invalidArgument("Default:InvalidArgument", { message: "branch does not exist" });
			const integrationRid = string(input.integrationRid) || null;
			await pg`insert into geotime_datasources (datasource_rid, dataset_rid, branch, integration_rid, configuration)
				values (${datasourceRid}, ${datasetRid}, ${branch}, ${integrationRid}, ${input})
				on conflict (datasource_rid) do update set dataset_rid = excluded.dataset_rid, branch = excluded.branch,
				integration_rid = excluded.integration_rid, configuration = excluded.configuration, observations = '[]'::jsonb, built_at = null`;
			return json({ datasourceRid });
		}
		if (rest === "/management/datasources" && method === "GET") {
			const rows = await pg`select * from geotime_datasources order by datasource_rid`;
			const datasources = [];
			const visible = await visibilityFor();
			for (const row of rows) {
				if (!byRid(row.dataset_rid) || !visible(row.dataset_rid)) continue;
				datasources.push(describe(row));
			}
			return json({ datasources });
		}
		if (rest === "/management/metadata" && method === "GET") {
			const row = await get(url.searchParams.get("datasourceRid") ?? "");
			if (!row) return resourceNotFound("Default:NotFound", { datasourceRid: url.searchParams.get("datasourceRid") ?? "" });
			await assertAccess(row.dataset_rid, READ);
			return json({ ...describe(row), schema: schemaOf(row.dataset_rid, row.branch)?.fields ?? [] });
		}
		const match = /^\/management\/datasource\/([^/]+)$/.exec(rest);
		if (match && method === "DELETE") {
			const rid = decodeURIComponent(match[1]);
			const row = await get(rid);
			if (!row) return resourceNotFound("Default:NotFound", { datasourceRid: rid });
			await assertAccess(row.dataset_rid, WRITE);
			await pg`delete from geotime_datasources where datasource_rid = ${rid}`;
			return json({});
		}
		if (rest === "/management/resolve" && method === "PUT") {
			const input = await body() as Data;
			const datasourceRids: Record<string, string> = {};
			for (const integrationRid of list(input.integrationRids)) {
				const [row] = await pg`select * from geotime_datasources where integration_rid = ${integrationRid}`;
				if (!row) continue;
				await assertAccess(row.dataset_rid, READ);
				datasourceRids[integrationRid] = row.datasource_rid;
			}
			return json({ datasourceRids });
		}
		if (rest === "/management/resolve/datasource" && method === "PUT") {
			const input = await body() as Data;
			const mapping: Record<string, Data> = {};
			for (const rid of list(input.datasourceRids)) {
				const row = await get(rid);
				if (!row) continue;
				await assertAccess(row.dataset_rid, READ);
				mapping[rid] = describe(row);
			}
			return json({ mapping });
		}
		if (rest === "/management/build" && method === "POST") {
			const input = await body() as Data;
			const row = await get(string(input.datasourceRid));
			if (!row) return resourceNotFound("Default:NotFound", { datasourceRid: string(input.datasourceRid) });
			await assertAccess(row.dataset_rid, WRITE);
			const index = await buildGeotimeIndex(row);
			return json({ datasourceRid: row.datasource_rid, datasetRid: row.dataset_rid, observationCount: index.observations.length, trackCount: index.trackCount, schema: schemaOf(row.dataset_rid, row.branch)?.fields ?? [] });
		}
		return undefined;
	},
} satisfies Service;
