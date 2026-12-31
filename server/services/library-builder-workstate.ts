import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { READ, WRITE } from "../lib/access";
import { endpointNotFound, invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { libraryRecordAllowed } from "./library-builder";

type Saved = { workState: unknown; stateVersion: string; ownerId?: string };
const visible = ({ ownerId, ...saved }: Saved) => saved;

const prefix = "/ai-fde/api/library-workstate";

export default {
	name: "library-builder-workstate",
	prefix,
	async handle({ path, method, body }) {
		const match = /^\/ai-fde\/api\/library-workstate\/([^/]+)\/([^/]+)$/.exec(path);
		if (!match) return endpointNotFound("LibraryBuilderWorkstateService", method, path);
		const libraryRid = decodeURIComponent(match[1]);
		const key = `${libraryRid}/${decodeURIComponent(match[2])}`;
		const namespace = "library-builder-workstate";
		if (!["GET", "POST", "DELETE"].includes(method)) return endpointNotFound("LibraryBuilderWorkstateService", method, path);
		const existing = await kvGet<Saved>(namespace, key);
		if (!(await libraryRecordAllowed(libraryRid, existing?.ownerId, method === "GET" ? READ : WRITE))) return resourceNotFound("LibraryBuilder:WorkStateNotFound", { libraryRid, sandboxId: match[2] });
		if (method === "POST") {
			const input = await body();
			if (!input?.workState || typeof input.workState !== "object") return invalidArgument();
			await migrate();
			return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${key}))`;
			const previous = await kvGet<Saved>(namespace, key);
			if (input.previousStateVersion != null && input.previousStateVersion !== previous?.stateVersion)
				return json({ errorCode: "CONFLICT", errorName: "LibraryBuilder:WorkStateVersionConflict", parameters: { stateVersion: previous?.stateVersion } }, 409);
			const saved: Saved = { workState: input.workState, stateVersion: crypto.randomUUID(), ownerId: previous?.ownerId ?? currentUser().id };
			await kvSet(namespace, key, saved);
			return json(visible(saved));
			});
		}
		if (method === "GET") {
			return existing ? json(visible(existing)) : json({ errorCode: "NOT_FOUND", errorName: "LibraryBuilder:WorkStateNotFound", parameters: { libraryRid: match[1], sandboxId: match[2] } }, 404);
		}
		if (method === "DELETE") {
			await migrate();
			await transaction(async () => {
				await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${key}))`;
				await pg`delete from kv where namespace = ${namespace} and key = ${key}`;
			});
			return json(null);
		}
		return endpointNotFound("LibraryBuilderWorkstateService", method, path);
	},
} satisfies Service;
