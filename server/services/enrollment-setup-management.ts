import { createHash } from "node:crypto";
import { kvGet, kvSet, pg, transaction } from "../db";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { enrollmentExists, readEnrollments } from "../lib/enrollment-store";
import { json, type Service } from "../router";

type LinkInfo = { expirationTime: string; attribution: { userId: string; time: string } };
type SetupContext = {
	id: string;
	name: string;
	administratorGrants: string[];
	organizationRid?: string;
	createdByMainframe: boolean;
	linkInfo?: LinkInfo;
};
type State = { contexts: Record<string, SetupContext>; secrets: Record<string, string> };
const prefix = "/control-panel/api/enrollment-setup-management/enrollment";
const namespace = "enrollment-setup-management";
const load = async (rid: string): Promise<State> => (await kvGet<State>(namespace, rid)) ?? { contexts: {}, secrets: {} };
const edit = <T>(rid: string, run: (state: State) => T | Promise<T>) => transaction(async () => {
	await pg`select pg_advisory_xact_lock(hashtext(${`${namespace}/${rid}`}))`;
	const state = await load(rid);
	const result = await run(state);
	if (!(result instanceof Response) || result.ok) await kvSet(namespace, rid, state);
	return result;
});

export default {
	name: "enrollment-setup-management", prefix,
	handle: async ({ path, method, body, url }) => {
		const match = path.slice(prefix.length).match(/^\/([^/]+)\/context(?:\/([^/]+)(\/setup-link)?)?$/);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		const contextId = match[2] ? decodeURIComponent(match[2]) : undefined;
		const link = Boolean(match[3]);
		if (!(await enrollmentExists(rid))) return resourceNotFound("ControlPanel:NotFound", { enrollmentRid: rid });
		if (!currentUser().isAdmin) return permissionDenied();
		if (!contextId && method === "GET") return json({ contexts: Object.values((await load(rid)).contexts) });
		if (!contextId && method === "POST") {
			const input = await body();
			const name = typeof input?.name === "string" ? input.name.trim() : "";
			const grants = input?.administratorGrants;
			if (!name || !Array.isArray(grants) || !grants.every((value: unknown) => ["ENROLLMENT", "ORGANIZATION", "AUTHENTICATION"].includes(String(value)))) return invalidArgument();
			if (grants.includes("ORGANIZATION") && (typeof input.organizationRid !== "string" || !(await readEnrollments()).enrollments[rid].organizations.includes(input.organizationRid))) return invalidArgument();
			return edit(rid, (state) => {
				if (Object.values(state.contexts).some((context) => context.name.toLowerCase() === name.toLowerCase())) return invalidArgument("ControlPanel:DuplicateName");
				const id = crypto.randomUUID();
				state.contexts[id] = { id, name, administratorGrants: [...new Set(grants)], organizationRid: typeof input.organizationRid === "string" ? input.organizationRid : undefined, createdByMainframe: false };
				return json({ contextId: id });
			});
		}
		if (!contextId) return undefined;
		if (method === "DELETE" && !link) return edit(rid, (state) => {
			if (!state.contexts[contextId]) return resourceNotFound();
			delete state.contexts[contextId];
			delete state.secrets[contextId];
			return new Response(null, { status: 204 });
		});
		if (method === "DELETE" && link) return edit(rid, (state) => {
			const context = state.contexts[contextId];
			if (!context) return resourceNotFound();
			delete context.linkInfo;
			delete state.secrets[contextId];
			return new Response(null, { status: 204 });
		});
		if (method === "POST" && link) return edit(rid, (state) => {
			const context = state.contexts[contextId];
			if (!context) return resourceNotFound();
			const password = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
			const linkInfo = { expirationTime: new Date(Date.now() + 7 * 86_400_000).toISOString(), attribution: { userId: currentUser().id, time: new Date().toISOString() } };
			context.linkInfo = linkInfo;
			state.secrets[contextId] = createHash("sha256").update(password).digest("hex");
			return json({ link: `${url.origin}/setup/${encodeURIComponent(rid)}/${contextId}`, linkInfo, password });
		});
		return undefined;
	},
} satisfies Service;
