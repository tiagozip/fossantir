import { kvGet, kvSet } from "../db";
import { assertAccess } from "../lib/access";
import { conjureErrorResponse, resourceNotFound } from "../lib/conjure";
import { type Service, json } from "../router";

const prefix = "/quiver/api/artifacts/v1/snapshots";
const ttlMs = new Map([ ["ONE_HOUR", 3600000], ["ONE_DAY", 86400000] ]);
type Snapshot = { sourceAnalysisRid: string; value: object; securityRid: string; expiresAt: number | null };
const service: Service = {
	name: "artifact-snapshots",
	prefix,
	handle: async (ctx) => {
		if (ctx.method === "POST" && ctx.path === prefix) {
			const body = await ctx.body();
			const { sourceAnalysisRid, value, timeToLive } = body ?? {};
			const securityRid = body?.securityRid ?? sourceAnalysisRid;
			const ttl = ttlMs.get(timeToLive);
			if (typeof sourceAnalysisRid !== "string" || !sourceAnalysisRid.trim() || typeof securityRid !== "string" || !securityRid.trim() || typeof value?.type !== "string" || !value.type.trim() || (timeToLive != null && !ttl)) return conjureErrorResponse("INVALID_ARGUMENT");
			if (!Object.hasOwn(value, value.type) || value[value.type] === null) return conjureErrorResponse("INVALID_ARGUMENT");
			await assertAccess(sourceAnalysisRid);
			await assertAccess(securityRid);
			const artifactSnapshotRid = `ri.quiver.main.artifact-snapshot.${crypto.randomUUID()}`;
			const snapshot: Snapshot = { sourceAnalysisRid, value, securityRid, expiresAt: ttl ? Date.now() + ttl : null };
			await kvSet("quiver-artifact-snapshots", artifactSnapshotRid, snapshot);
			return json({ artifactSnapshotRid });
		}
		const match = ctx.path.slice(prefix.length).match(/^\/snapshot\/([^/]+)$/);
		if (ctx.method !== "GET" || !match) return;
		const rid = decodeURIComponent(match[1]);
		const stored = await kvGet<Snapshot>("quiver-artifact-snapshots", rid);
		if (!stored || (stored.expiresAt !== null && stored.expiresAt <= Date.now())) return resourceNotFound("Quiver:ArtifactSnapshotNotFound", { artifactSnapshotRid: rid });
		await assertAccess(stored.sourceAnalysisRid);
		await assertAccess(stored.securityRid);
		return json({ sourceAnalysisRid: stored.sourceAnalysisRid, value: stored.value, artifactSnapshotRid: rid });
	},
};
export default service;
