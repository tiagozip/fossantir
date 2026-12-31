import { assertAccess, governedRid, isAdminCaller, WRITE } from "../lib/access";
import { conjureErrorResponse } from "../lib/conjure";
import { deleteCachedLogsForOwner } from "../lib/execution-history-logs";
import { deleteLogsForOwner } from "./log-receiver";
import { json, type Service } from "../router";

const prefix = "/foundry-telemetry-service/api/log-deletion/owningRid";

export default {
	name: "log-deletion",
	prefix,
	async handle({ path, method }) {
		if (method !== "DELETE") return undefined;
		const match = /^\/([^/]+)$/.exec(path.slice(prefix.length));
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		if (!governedRid(rid) && !isAdminCaller()) return conjureErrorResponse("PERMISSION_DENIED");
		await assertAccess(rid, WRITE);
		const deleted = await deleteLogsForOwner(rid);
		await deleteCachedLogsForOwner(rid);
		return json({ deleted });
	},
} satisfies Service;
