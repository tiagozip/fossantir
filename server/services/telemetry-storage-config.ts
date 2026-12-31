import { pg } from "../db";
import { isAdminCaller, organizationOf, organizationsOf } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid, org } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

const prefix = "/foundry-telemetry-service/api";
const configObject = (input: unknown): input is Record<string, unknown> => !!input && typeof input === "object" && !Array.isArray(input);
const exportsFor = async (rid: string) => (await pg`select export_id, config from telemetry_exports where org_rid = ${rid} order by export_id`).map((row) => ({ ...row.config, exportId: row.export_id }));

export default {
	name: "telemetry-storage-config",
	prefix,
	async handle({ method, path, body }: Ctx) {
		const rest = path.slice(prefix.length);
		const user = currentUser();
		const organizations = organizationsOf(user.id);
		const belongs = (rid: string) => isAdminCaller() || (organizations.length ? organizations.includes(rid) : rid === org.rid);
		if (rest === "/storage-config/projects/exports" && method === "POST") {
			const { projectRids } = (await body()) ?? {};
			if (!Array.isArray(projectRids) || projectRids.some((rid) => typeof rid !== "string")) return invalidArgument();
			const projects = projectRids.flatMap((rid) => {
				const project = byRid(rid);
				if (project?.type !== "compass-project") return [];
				const owner = organizationOf(rid) ?? org.rid;
				return belongs(owner) ? [{ rid, owner }] : [];
			});
			const configs = new Map(await Promise.all([...new Set(projects.map(({ owner }) => owner))].map(async (owner) => [owner, await exportsFor(owner)] as const)));
			return json(Object.fromEntries(projects.map(({ rid, owner }) => [rid, { exports: (configs.get(owner) ?? []).filter((config) => !Array.isArray(config.projectRids) || config.projectRids.includes(rid)) }])));
		}
		const match = rest.match(/^\/storage-config\/exports\/([^/]+)(?:\/([^/]+)(\/update)?)?$/);
		if (!match) return;
		const [, encodedOrg, segment, update] = match;
		const orgRid = decodeURIComponent(encodedOrg);
		if (!belongs(orgRid)) return permissionDenied();
		if (!segment && method === "GET") return json({ exports: await exportsFor(orgRid) });
		if (!segment) return;
		if (!user.isAdmin) return permissionDenied();
		if (segment === "create" && !update && method === "POST") {
			const config = await body();
			if (!configObject(config) || !configObject(config.typeSpecificExport)) return invalidArgument();
			const exportId = crypto.randomUUID();
			await pg`insert into telemetry_exports (org_rid, export_id, config) values (${orgRid}, ${exportId}, ${config})`;
			return json({ ...config, exportId });
		}
		const exportId = decodeURIComponent(segment);
		if (update && method === "PUT") {
			const patch = await body();
			if (!configObject(patch) || ("typeSpecificExport" in patch && !configObject(patch.typeSpecificExport))) return invalidArgument();
			const [row] = await pg`update telemetry_exports set config = config || ${patch}::jsonb where org_rid = ${orgRid} and export_id = ${exportId} returning config`;
			return row ? json({ ...row.config, exportId }) : resourceNotFound();
		}
		if (!update && method === "DELETE") {
			await pg`delete from telemetry_exports where org_rid = ${orgRid} and export_id = ${exportId}`;
			return new Response(null, { status: 204 });
		}
	},
} satisfies Service;
