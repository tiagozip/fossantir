import { expect, test } from "bun:test";
import { kvGet, kvSet, pg } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { enrollmentRid } from "../lib/workspace-settings-store";
import service from "../services/nexus-configuration";

const call = async (rest: string, value: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${rest}`);
	const response = await service.handle({ path: url.pathname, url, method: "PUT", req: new Request(url, { method: "PUT" }), body: async () => value });
	if (!response) throw new Error(`Unhandled ${rest}`);
	expect(response.ok).toBe(true);
	return response.status === 204 ? undefined : response.json();
};

const operations = [
	["/configuration/set-aggregation-ingest-config", "/configuration/get-aggregation-ingest-config", "aggregationIngestConfig"],
	["/configuration/set-hierarchy-config", "/configuration/get-hierarchy-config", "hierarchyConfig"],
	["/configuration/set-materiel-taxonomies-config", "/configuration/get-materiel-taxonomies-config", "materielTaxonomiesConfig"],
	["/configuration/set-namespace-config", "/configuration/get-namespace-config", "namespaceConfig"],
	["/configuration/set-promoted-hierarchies-config", "/configuration/get-promoted-hierarchies-config", "promotedHierarchiesConfig"],
] as const;

test("configuration round trips by kind and namespace, and resolves overrides", async () => {
	const namespaceRid = `ri.test.main.namespace.${crypto.randomUUID()}`;
	const unresolved = `${namespaceRid}-unconfigured`;
	const expected = {} as Record<string, unknown>;
	const globalKey = JSON.stringify([enrollmentRid, "hierarchyConfig"]);
	const previous = await kvGet("nexus-configuration", globalKey);
	try {
		for (const [set, get, kind] of operations) {
			const config = { selected: [kind], enabled: true };
			expect(await call(get, { namespaceRid })).toEqual({});
			expect(await call(set, { namespaceRid, [kind]: config })).toBeUndefined();
			expect(await call(get, { namespaceRid })).toEqual(config);
			const replacement = { selected: [`${kind}-replacement`], enabled: false };
			expect(await call(set, { namespaceRid, config: replacement })).toBeUndefined();
			expect(await call(get, { namespaceRid })).toEqual(replacement);
			expect(await kvGet("nexus-configuration", JSON.stringify([namespaceRid, kind]))).toEqual(replacement);
			expect(await call(get, { namespaceRid: unresolved })).toEqual({});
			expected[kind] = replacement;
		}
		const global = { selected: ["inherited"] };
		await call("/configuration/set-hierarchy-config", { hierarchyConfig: global });
		expect(await call("/configuration/resolve-config", { namespaceRid })).toEqual(expected);
		expect(await call("/configuration/resolve-config", { namespaceRid: unresolved })).toMatchObject({ hierarchyConfig: global });
	} finally {
		for (const [, , kind] of operations) {
			const key = JSON.stringify([namespaceRid, kind]);
			await pg`DELETE FROM kv WHERE namespace = ${"nexus-configuration"} AND key = ${key}`;
		}
		if (previous !== undefined) await kvSet("nexus-configuration", globalKey, previous);
		else await pg`DELETE FROM kv WHERE namespace = ${"nexus-configuration"} AND key = ${globalKey}`;
	}
});

test("configuration rejects invalid scopes and non-admin writes without changing state", async () => {
	const namespaceRid = `ri.test.main.namespace.${crypto.randomUUID()}`;
	const url = new URL("http://localhost/ai-fde/api/configuration/set-namespace-config");
	const request = (value: unknown) => service.handle({
		path: url.pathname,
		url,
		method: "PUT",
		req: new Request(url, { method: "PUT" }),
		body: async () => value,
	});
	expect((await request({ namespaceRid: "", namespaceConfig: {} }))?.status).toBe(400);
	expect((await request({ namespaceRid, namespaceConfig: [] }))?.status).toBe(400);
	const denied = await userContext.run({ ...fallbackUser, isAdmin: false }, () => request({ namespaceRid, namespaceConfig: { enabled: true } }));
	expect(denied?.status).toBe(403);
	expect(await call("/configuration/get-namespace-config", { namespaceRid })).toEqual({});
});
