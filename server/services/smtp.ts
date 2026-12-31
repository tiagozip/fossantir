import { kvGet, kvSet } from "../db";
import { invalidArgument, permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { deleteCredential, getCredential, putCredential } from "../lib/credentials";
import { json, type Service } from "../router";

const prefix = "/email-service/api/smtp";
type Enrollment = { configuration?: Record<string, unknown>; domains: string[]; enabled: boolean };
const enrollments = new Map<string, Enrollment>(
	Object.entries((await kvGet<Record<string, Enrollment>>("smtp", "enrollments")) ?? {}),
);
const save = () => kvSet("smtp", "enrollments", Object.fromEntries(enrollments));
const state = (rid: string) => enrollments.get(rid) ?? { domains: [], enabled: false };
const validConfiguration = (value: unknown): value is Record<string, unknown> => {
	if (!value || typeof value !== "object" || Array.isArray(value)) return false;
	const config = value as Record<string, unknown>;
	return typeof config.host === "string" && config.host.length > 0 && Number.isInteger(config.port) && Number(config.port) > 0 && Number(config.port) <= 65535 && ["SMTPS", "SMTP_TLS"].includes(String(config.protocol));
};

export default {
	name: "smtp",
	prefix,
	async handle({ path, method, body }) {
		const route = path.slice(prefix.length);
		const match = route.match(/^\/(?:configuration|status)\/([^/]+)(?:\/(credentials|domain|domains))?$/);
		if (!match) return undefined;
		if (!currentUser().isAdmin) return permissionDenied();
		if (route.startsWith("/status/") && match[2]) return undefined;
		const rid = decodeURIComponent(match[1]);
		const suffix = match[2];
		const current = state(rid);
		if (route.startsWith("/status/")) {
			if (method === "GET") return json(current.enabled);
			if (method === "POST") {
				const input = await body();
				if (typeof input !== "boolean") return invalidArgument();
				current.enabled = input;
				enrollments.set(rid, current);
				await save();
				return new Response(null, { status: 204 });
			}
			return undefined;
		}
		if (!suffix && method === "GET")
			return current.configuration ? json(current.configuration) : new Response(null, { status: 204 });
		if (!suffix && method === "POST") {
			const input = await body();
			if (!validConfiguration(input)) return invalidArgument();
			current.configuration = { host: input.host, port: input.port, protocol: input.protocol, defaultSenderAddress: input.defaultSenderAddress ?? "" };
			enrollments.set(rid, current);
			await save();
			return new Response(null, { status: 204 });
		}
		if (!suffix && method === "DELETE") {
			enrollments.delete(rid);
			await deleteCredential("smtp", rid);
			await save();
			return new Response(null, { status: 204 });
		}
		if (suffix === "credentials" && method === "POST") {
			const input = await body();
			if (!input || typeof input.username !== "string" || typeof input.password !== "string")
				return invalidArgument();
			await putCredential("smtp", rid, input);
			return new Response(null, { status: 204 });
		}
		if (suffix === "domains" && method === "GET")
			return json(current.domains.map((domain) => ({ domain, valid: false })));
		if (suffix === "domain" && (method === "POST" || method === "DELETE")) {
			const input = await body();
			if (typeof input !== "string" || !input.trim()) return invalidArgument();
			const domain = input.trim().toLowerCase();
			if (!/^(\w[\w-]*\.)+[a-z]{2,63}$/.test(domain)) return invalidArgument();
			current.domains = method === "POST" ? [...new Set([...current.domains, domain])] : current.domains.filter((item) => item !== domain);
			enrollments.set(rid, current);
			await save();
			return new Response(null, { status: 204 });
		}
		return undefined;
	},
} satisfies Service;

export const smtpCredential = (enrollmentRid: string) => getCredential<Record<string, string>>("smtp", enrollmentRid);
