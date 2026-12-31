import { expect, test } from "bun:test";
import { kvGet } from "../db";
import sourceImport from "../services/code-resource-source-import";
import magritte, { type SourceRecord } from "../services/magritte-coordinator";

const call = async (method: string, path: string, input?: unknown) => {
	const service = path.startsWith("/code-resource-source-import/") ? sourceImport : magritte;
	const base = service === sourceImport ? "/ai-fde/api" : magritte.prefix;
	const url = new URL(`http://localhost${base}${path}`);
	const res = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => input });
	if (!res) throw new Error(`Unhandled ${method} ${path}`);
	return res;
};

test("source imports and usage restrictions share persisted Magritte source configuration", async () => {
	const create = async (runtimePlatform: unknown) => {
		const res = await call("POST", "/sources", { name: "source import fixture", sourceType: "jdbc", runtimePlatform });
		expect(res.status).toBe(200);
		return (await res.json()).rid as string;
	};
	const source = await create({ type: "cloud", cloud: {} });
	const other = await create({ type: "agent", agent: {} });
	const repo = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	const forward = `/code-resource-source-import/code-resources/${repo}/sources`;
	const reverse = `/code-resource-source-import/sources/${source}/code-resources`;
	const networking = `/code-resource-source-import/code-resources/${repo}/require-source-based-networking`;
	const restriction = `/code-resource-source-import/sources/${source}/usage-restrictions`;
	const result = async (method: string, path: string, input?: unknown) => {
		const res = await call(method, path, input);
		expect(res.status).toBe(200);
		return res.json();
	};
	expect((await call("PUT", forward, { sourceRids: [source, other] })).status).toBe(204);
	expect((await result("GET", forward)).sourceRids).toEqual([source, other]);
	expect((await result("GET", reverse)).codeResourceRids).toEqual([repo]);
	expect((await result("GET", networking)).sourceRids).toEqual([source]);
	expect((await result("POST", "/code-resource-source-import/sources/require-source-based-networking", { sourceRids: [source, other, "missing"] })).sourceRids).toEqual([source]);
	const flags = { allowStemmaRepositoriesUsage: true, allowDeployedApplicationsUsage: false };
	expect((await call("PUT", restriction, flags)).status).toBe(204);
	expect((await result("PUT", "/code-resource-source-import/sources/usage-restrictions/bulk", { sourceRids: [source, other] })).usageRestrictions).toEqual({ [source]: flags, [other]: {} });
	expect((await call("DELETE", reverse, { codeResourceRids: [repo] })).status).toBe(204);
	expect((await result("GET", forward)).sourceRids).toEqual([other]);
	const stored = (await kvGet<SourceRecord[]>("magritte-coordinator", "sources"))?.find((row) => row.rid === source);
	expect(stored?.config.codeResourceImports).toEqual([]);
	expect(stored?.config.codeResourceImportUsageRestrictionsV2).toEqual(flags);
});
