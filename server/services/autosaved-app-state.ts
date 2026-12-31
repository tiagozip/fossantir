import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { conjureErrorResponse } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const namespace = "hubble-autosaved-app-state";

const service: Service = {
	name: "autosaved-app-state",
	prefix: "/hubble-server/api",
	handle: async ({ path, method, body }) => {
		if (method !== "POST") return undefined;
		const match = path.match(/^\/hubble-server\/api\/autosaved\/(get\/)?([^/]+)\/([^/]+)\/([^/]+)$/);
		if (!match) return undefined;
		const locator = {
			sessionId: decodeURIComponent(match[2]),
			secureStateId: decodeURIComponent(match[3]),
			version: Number(match[4]),
		};
		if (!/^\d+$/.test(match[4]) || !Number.isSafeInteger(locator.version)) return conjureErrorResponse("INVALID_ARGUMENT");
		const key = JSON.stringify([locator.sessionId, locator.secureStateId, locator.version]);
		if (match[1]) {
			const saved = await kvGet<{ locator: typeof locator; state: unknown; metadata: object }>(namespace, key);
			if (!saved) return conjureErrorResponse("NOT_FOUND");
			return json({ type: "success", success: { state: saved } });
		}
		const state = await body();
		const metadata = { createdBy: currentUser().id, createdAt: new Date().toISOString() };
		await migrate();
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${namespace + key}))`;
			const existing = await kvGet<{ metadata: { createdBy?: string } }>(namespace, key);
			if (existing && existing.metadata?.createdBy !== currentUser().id) return conjureErrorResponse("PERMISSION_DENIED");
			await kvSet(namespace, key, { locator, state, metadata });
			return json({ locator });
		});
	},
};

export default service;
