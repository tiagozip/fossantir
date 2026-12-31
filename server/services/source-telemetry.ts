import { pg } from "../db";
import { assertAccess } from "../lib/access";
import { permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { executionLogs } from "../lib/execution-history-logs";
import { type Ctx, json, type Service } from "../router";
import { magritteSourceOf } from "./magritte-coordinator";

const createService = (base: string): Service => {
	const prefix = `${base}/source/telemetry`;
	return {
		name: "source-telemetry",
		prefix,
		async handle({ path, method }: Ctx) {
			const match = /^\/([^/]+)\/details$/.exec(path.slice(prefix.length));
			if (method !== "GET" || !match) return;
			const sourceId = decodeURIComponent(match[1]);
			const source = magritteSourceOf(sourceId);
			if (!source) return resourceNotFound("Magritte:SourceNotFound", { sourceRid: sourceId });
			if (source.createdBy !== currentUser().id && !currentUser().isAdmin) return permissionDenied();
			await assertAccess(sourceId);
			const [session] = await pg`select session_id from telemetry_sessions
				where owning_rid = ${sourceId} order by last_write desc, session_id limit 1`;
			if (session) return json({ details: { containerRid: sourceId, sessionId: session.session_id } });
			const log = executionLogs({ owningRid: sourceId }, "service").findLast((entry) => typeof entry.sessionId === "string" && entry.sessionId.length > 0);
			return json({ details: log ? { containerRid: sourceId, sessionId: log.sessionId } : {} });
		},
	};
};

export const magritteSourceTelemetry = createService("/magritte-coordinator/api");
export default createService("/ai-fde/api");
