import { kvGet, kvSet } from "../db";
import { authorize, deniedResponse, READ } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { getCredential, putCredential } from "../lib/credentials";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";
import { magritteSourceOf } from "./magritte-coordinator";

const prefix = "/foundry-container-service/api/internal";
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const digest = (secret: string) => new Bun.CryptoHasher("sha256").update(secret).digest("hex");

export default {
	name: "external-systems",
	prefix,
	async handle({ method, path, body }) {
		if (method !== "POST") return undefined;
		const action = path.slice(prefix.length + 1);
		if (action !== "sources" && action !== "direct-egress-and-credentials") return undefined;
		const input = await body();
		if (!object(input)) return invalidArgument();
		const userId = currentUser().id;
		if (action === "sources") {
			if (!Array.isArray(input.sources) || input.sources.some((rid) => typeof rid !== "string")) return invalidArgument();
			const sources = [...new Set(input.sources as string[])];
			const found = [];
			for (const rid of sources) {
				const source = magritteSourceOf(rid);
				if (!source) return resourceNotFound(undefined, { sourceRid: rid });
				const decision = await authorize(rid, READ);
				if (!decision.allowed) return deniedResponse(decision);
				found.push(source);
			}
			const resolvedSources = [];
			for (const source of found) {
				const rid = source.rid;
				const accessKey = crypto.randomUUID();
				const secret = crypto.randomUUID();
				const expiresAt = new Date(Date.now() + 300000).toISOString();
				await putCredential("external-system-access", accessKey, { sourceRid: rid, userId, secretDigest: digest(secret), expiresAt });
				await kvSet("external-systems", `${userId}:source:${rid}`, { sourceRid: rid, accessKey, expiresAt });
				resolvedSources.push({ datasetLocator: { datasetRid: rid, datasetProperties: { credential: { oneTimeAccessKeyAndSecretPair: { accessKey, secret } } } }, sourceType: source.sourceType });
			}
			return json({ resolvedSources }, { headers: { "cache-control": "no-store" } });
		}
		const credentials = input.credentials ?? {};
		const policyRids = input.networkEgressPolicyRids ?? input.egressPolicyRids ?? [];
		if (!object(credentials) || !Array.isArray(policyRids) || policyRids.some((rid) => typeof rid !== "string")) return invalidArgument();
		const policies = (await kvGet<Record<string, { isRevoked: boolean; approvalState: string }>>("network-egress-policies", "policies")) ?? {};
		for (const rid of policyRids) {
			const policy = policies[rid];
			if (!policy) return resourceNotFound(undefined, { policyRid: rid });
			if (policy.isRevoked || policy.approvalState !== "APPROVED") return permissionDenied();
			const decision = await authorize(rid, READ);
			if (!decision.allowed) return deniedResponse(decision);
		}
		const resolved: [string, unknown][] = [];
		for (const [alias, value] of Object.entries(credentials)) {
			if (typeof value !== "string" && !object(value)) return invalidArgument();
			const credentialId = object(value) && typeof value.credentialId === "string" ? value.credentialId : undefined;
			if (credentialId) {
				const credential = getCredential("magritte-credential", credentialId);
				const entries = (await kvGet<{ credentialId: string; createdBy: string }[]>("magritte-coordinator", "credentials")) ?? [];
				if (!credential || !entries.some((entry) => entry.credentialId === credentialId && entry.createdBy === userId)) return permissionDenied();
				resolved.push([alias, credential]);
			} else resolved.push([alias, value]);
		}
		await putCredential("external-system-direct", userId, Object.fromEntries(resolved));
		const result = { networkEgressPolicyRids: [...new Set(policyRids)], credentialAliases: Object.keys(credentials) };
		await kvSet("external-systems", `${userId}:direct`, result);
		return json(result);
	},
} satisfies Service;
