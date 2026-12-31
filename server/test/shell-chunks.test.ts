import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { shellChunkBundleAliases } from "../lib/shell-chunks";

const bundles = join(import.meta.dir, "..", "..", "bundles", "frontend");

test("issues-app chrome chunks resolve to patches on its own jsonp global", () => {
	const aliases = shellChunkBundleAliases();
	const chunks = [
		{
			id: "32903",
			hash: "329984953a877b961247fc865cb4695e1655db90a1991b976d52b07551ebf070",
			entries: { "107045": "NotificationListener" },
		},
		{
			id: "88525",
			hash: "6296bf9db285386a15b5cc975a6a321ad5d7dc357f0a0e524d819c20c647cfe7",
			entries: {},
		},
		{
			id: "92582",
			hash: "49c6993de949043b050e1e451e92a909217198a11580f35db2eebc65b97a2a60",
			entries: { "19": "AIPAssistWrapperInternal", "860364": "AipAssistRefactor" },
		},
		{
			id: "96855",
			hash: "7c0be2aabd317ab8add935d6a1b39d645580f71519ec1f96cf0826c4f9393f10",
			entries: {},
		},
	];
	for (const { id, hash, entries } of chunks) {
		const from = aliases[`${hash}.js`]?.from;
		expect(from).toBe(`../../patches/issues-app/${id}.js`);
		const self: {
			foundryIssuesAppJsonpFunction: [string[], Record<string, unknown>][];
		} = { foundryIssuesAppJsonpFunction: [] };
		runInNewContext(readFileSync(join(bundles, from ?? ""), "utf8"), { self });
		expect(self.foundryIssuesAppJsonpFunction).toHaveLength(1);
		const [[ids, modules]] = self.foundryIssuesAppJsonpFunction;
		expect(ids).toEqual([id]);
		for (const [moduleId, exportName] of Object.entries(entries)) {
			const factory = modules[moduleId];
			expect(typeof factory).toBe("function");
			expect(String(factory)).toContain(`${exportName}:`);
		}
	}
});
