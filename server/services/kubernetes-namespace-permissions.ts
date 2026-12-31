import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { json, type Service } from "../router";

const prefix = "/ai-fde/api/k8s-namespace-permissions";
const namespaceKey = (namespace: unknown) => {
	if (!namespace || typeof namespace !== "object" || Array.isArray(namespace)) return undefined;
	const value = namespace as Record<string, unknown>;
	if (typeof value.namespaceName !== "string" || !value.namespaceName) return undefined;
	return JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))));
};

type Grants = Record<string, unknown[]>;
const patches = (value: unknown): Grants => {
	if (!value || typeof value !== "object") return {};
	const grants = (value as { grants?: unknown }).grants;
	if (!grants || typeof grants !== "object" || Array.isArray(grants)) return {};
	return Object.fromEntries(Object.entries(grants).filter(([, entries]) => Array.isArray(entries))) as Grants;
};
const signature = (value: unknown) => JSON.stringify(value);

export default {
	name: "kubernetes-namespace-permissions",
	prefix,
	async handle({ path, method, body }) {
		if (path !== `${prefix}/k8s-namespace-grants` || !["POST", "PUT"].includes(method)) return undefined;
		if (!currentUser().isAdmin) return permissionDenied();
		const input = await body();
		if (method === "POST") {
			if (!Array.isArray(input?.namespaces)) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const allNamespaceGrants = [];
			for (const namespace of input.namespaces) {
				const key = namespaceKey(namespace);
				if (!key) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
				const grants = (await kvGet<Grants>("k8s-namespace-grants", key)) ?? {};
				allNamespaceGrants.push({ namespace, roleGrants: { grants } });
			}
			return json({ allNamespaceGrants });
		}
		const key = namespaceKey(input?.namespace);
		if (!key) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		const add = patches(input.addGrantPatches);
		const remove = patches(input.removeGrantPatches);
		await migrate();
		await transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${`k8s-namespace-grants:${key}`}))`;
			const grants = (await kvGet<Grants>("k8s-namespace-grants", key)) ?? {};
			for (const role of new Set([...Object.keys(add), ...Object.keys(remove)])) {
				const deleted = new Set((remove[role] ?? []).map(signature));
				const next = (grants[role] ?? []).filter((entry) => !deleted.has(signature(entry)));
				const present = new Set(next.map(signature));
				for (const entry of add[role] ?? []) {
					if (!present.has(signature(entry))) next.push(entry);
					present.add(signature(entry));
				}
				grants[role] = next;
			}
			await kvSet("k8s-namespace-grants", key, grants);
		});
		return json({});
	},
} satisfies Service;
