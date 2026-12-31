import { kvGet, pg } from "../db";
import { resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";
import { magritteSourceOf } from "./magritte-coordinator";

const prefix = "/magritte-coordinator/api/exploration/readiness/source";
const namespace = "exploration-readiness";
type Session = { sourceId: string; ready: boolean; lastExploredAt: string };

export default {
	name: namespace,
	prefix,
	async handle({ path, method }) {
		const match = /^\/([^/]+)$/.exec(path.slice(prefix.length));
		if (!match || (method !== "GET" && method !== "DELETE")) return undefined;
		const sourceId = decodeURIComponent(match[1]);
		if (!magritteSourceOf(sourceId)) return resourceNotFound(undefined, { sourceId });
		const session = await kvGet<Session>(namespace, sourceId);
		if (method === "GET") return json(session ?? { sourceId, ready: false });
		await pg`delete from kv where namespace = ${namespace} and key = ${sourceId}`;
		return new Response(null, { status: 204 });
	},
} satisfies Service;
