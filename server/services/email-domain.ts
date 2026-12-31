import { kvGet, kvSet, migrate, pg } from "../db";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

type Domain = { domain: string; status: "PENDING_VERIFICATION"; dnsRecords: unknown[] };
const prefix = "/email-service/api/domain";
const namespace = "email-service:domains";
const read = async (rid: string) => ({ domain: (await kvGet<Domain>(namespace, rid)) ?? null });

export default {
	name: "email-domain",
	prefix,
	async handle({ path, method, body }) {
		if (path === `${prefix}/by-enrollments` && method === "POST") {
			const input = await body();
			const rids = Array.isArray(input) ? input : input?.enrollmentRids;
			if (!Array.isArray(rids) || rids.some((rid) => typeof rid !== "string" || !rid)) return invalidArgument();
			const keys = [...new Set<string>(rids)];
			if (!keys.length) return json({});
			await migrate();
			const stored = await pg`select key, value from kv where namespace = ${namespace} and key in ${pg(keys)}`;
			const domains = new Map<string, Domain>(stored.map(({ key, value }) => [key, value]));
			return json(Object.fromEntries(keys.map((rid) => [rid, domains.get(rid) ?? null])));
		}
		const match = /^\/email-service\/api\/domain\/by-enrollment\/([^/]+)$/.exec(path);
		if (!match) return undefined;
		const rid = decodeURIComponent(match[1]);
		if (method === "GET") return json(await read(rid));
		if (method !== "PUT" && method !== "DELETE") return undefined;
		if (!currentUser().isAdmin) return permissionDenied();
		if (method === "DELETE") {
			await migrate();
			await pg`delete from kv where namespace = ${namespace} and key = ${rid}`;
			return new Response(null, { status: 204 });
		}
		const input = await body();
		const domain = typeof input?.domain === "string" ? input.domain.trim().toLowerCase() : "";
		if (domain.length > 253 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) return invalidArgument("CustomSenderDomainInvalid", { domain });
		const value: Domain = { domain, status: "PENDING_VERIFICATION", dnsRecords: [] };
		await migrate();
		await kvSet(namespace, rid, value);
		return json({ domain: value });
	},
} satisfies Service;
