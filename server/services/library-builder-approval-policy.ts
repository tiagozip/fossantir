import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { READ, WRITE } from "../lib/access";
import { conflict, endpointNotFound, invalidArgument, resourceNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { libraryRecordAllowed } from "./library-builder";

type Saved = { policy: unknown; policyRidAndVersion: { policyRid: string; version: number }; ownerId?: string };
const visible = ({ ownerId, ...saved }: Saved) => saved;

const prefix = "/ai-fde/api";

export default {
	name: "library-builder-approval-policy",
	prefix,
	async handle({ path, method, body }) {
		const match = /^\/ai-fde\/api\/([^/]+)\/library-approval-policy\/v1$/.exec(path);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		const namespace = "library-builder-approval-policy";
		if (method !== "GET" && method !== "POST") return endpointNotFound("LibraryBuilderApprovalsPolicyService", method, path);
		const existing = await kvGet<Saved>(namespace, rid);
		if (!(await libraryRecordAllowed(rid, existing?.ownerId, method === "GET" ? READ : WRITE))) return resourceNotFound(undefined, { libraryRid: rid });
		if (method === "GET") {
			const saved = existing;
			return saved ? json(visible(saved)) : resourceNotFound(undefined, { libraryRid: rid });
		}
		if (method === "POST") {
			const input = await body();
			if (!input?.policy || typeof input.policy !== "object") return invalidArgument();
			await migrate();
			return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${rid}))`;
			const previous = await kvGet<Saved>(namespace, rid);
			if (input.policyRidAndVersion && (input.policyRidAndVersion.policyRid !== previous?.policyRidAndVersion.policyRid || input.policyRidAndVersion.version !== previous?.policyRidAndVersion.version))
				return conflict("LibraryBuilder:LibraryBuilderEditConflict", { libraryRid: rid });
			const saved: Saved = {
				ownerId: previous?.ownerId ?? currentUser().id,
				policy: input.policy,
				policyRidAndVersion: {
					policyRid: previous?.policyRidAndVersion ? previous.policyRidAndVersion.policyRid : `ri.library-builder.main.approval-policy.${crypto.randomUUID()}`,
					version: (previous?.policyRidAndVersion.version ?? 0) + 1,
				},
			};
			await kvSet(namespace, rid, saved);
			return json(visible(saved));
			});
		}
		return endpointNotFound("LibraryBuilderApprovalsPolicyService", method, path);
	},
} satisfies Service;
