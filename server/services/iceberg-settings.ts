import { kvGet, kvSet, pg } from "../db";
import { authorize, claimOf, READ } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { permissionDenied } from "../lib/conjure";
import { byRid } from "../lib/store";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { type Ctx, json } from "../router";

const namespace = "iceberg-settings";
type Settings = Record<string, unknown>;
const record = (value: unknown): value is Settings =>
	value !== null && typeof value === "object" && !Array.isArray(value);
const error = (status: number, errorName: string) =>
	json({ errorCode: status === 404 ? "NOT_FOUND" : "INVALID_ARGUMENT", errorName, errorInstanceId: crypto.randomUUID(), parameters: {} }, { status });

const effective = async (rid: string, version: string): Promise<Settings> => {
	const lineage: string[] = [];
	const visited = new Set<string>();
	let resource = byRid(rid);
	while (resource && !visited.has(resource.rid)) {
		visited.add(resource.rid);
		lineage.unshift(resource.rid);
		resource = resource.parent ? byRid(resource.parent) : undefined;
	}
	const enrollment = await kvGet<Settings>(namespace, `enrollment:${version}:${enrollmentRid}`);
	const settings: Settings = { ...(enrollment ?? {}) };
	for (const ancestor of lineage) {
		const overrides = await kvGet<Settings>(namespace, `folder:${version}:${ancestor}`);
		if (overrides) Object.assign(settings, overrides);
	}
	const own = await kvGet<Settings>(namespace, `table:${version}:${rid}`);
	return { ...settings, ...(own ?? {}) };
};

export const icebergSettingsRoute = async (ctx: Ctx): Promise<Response | undefined> => {
	const rest = ctx.path.slice("/ai-fde/api".length);
	const enrollment = rest.match(/^\/settings\/(v2\/)?enrollment\/([^/]+)$/);
	if (enrollment && (ctx.method === "GET" || ctx.method === "POST")) {
		const version = enrollment[1] ? "v2" : "v1";
		const rid = decodeURIComponent(enrollment[2]);
		const key = `enrollment:${version}:${rid}`;
		if (ctx.method === "GET") return json((await kvGet<Settings>(namespace, key)) ?? {});
		if (!currentUser().isAdmin) return permissionDenied();
		const input = await ctx.body();
		if (!record(input)) return error(400, "IcebergSettingsService:InvalidSettings");
		await kvSet(namespace, key, input);
		return json(input);
	}
	const table = rest.match(/^\/settings\/(v2\/)?tables\/([^/]+)$/);
	if (table && ctx.method === "GET") {
		const version = table[1] ? "v2" : "v1";
		return json(await effective(decodeURIComponent(table[2]), version));
	}
	if (rest === "/settings/folders/settings" && ctx.method === "POST") {
		const input = await ctx.body();
		const ids: unknown = Array.isArray(input) ? input : input?.folderRids ?? input?.folders;
		if (!Array.isArray(ids) || !ids.every((rid) => typeof rid === "string"))
			return error(400, "IcebergSettingsService:InvalidFolders");
		return json(Object.fromEntries(await Promise.all(ids.map(async (rid: string) => [rid, await effective(rid, "v2")]))));
	}
	const test = rest.match(/^\/settings\/test-connection\/([^/]+)$/);
	if (test && ctx.method === "GET") {
		const rid = decodeURIComponent(test[1]);
		const stored = (await pg`select rid, name, type, config, secret_ref from connections where rid = ${rid}`)[0];
		if (!stored) return error(404, "IcebergSettingsService:ConnectionNotFound");
		const user = currentUser();
		if (!user.isAdmin && claimOf(rid)?.createdBy !== user.id)
			return error(404, "IcebergSettingsService:ConnectionNotFound");
		if (!(await authorize(rid, READ)).allowed)
			return error(404, "IcebergSettingsService:ConnectionNotFound");
		const { testConnection } = await import("../query/introspect");
		const result = await testConnection({ rid: stored.rid, name: stored.name, type: stored.type, config: stored.config, secretRef: stored.secret_ref });
		return json(
			result.ok
				? { type: "success", success: { version: result.version, durationMs: result.ms } }
				: { type: "failure", failure: { message: result.error } },
		);
	}
	return undefined;
};
