import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { devOpsBundleAliases, devOpsChunkHashes } from "../lib/dev-ops-chunks";

const frontend = resolve(import.meta.dir, "..", "..", "bundles", "frontend");
const jsonpGlobal = "foundryMarketplacePackagingAppJsonpFunction";

test("dev-ops serves executable app-specific notification and assist chunks", () => {
	const aliases = devOpsBundleAliases();
	for (const [id, hash] of Object.entries(devOpsChunkHashes)) {
		const alias = aliases[`${hash}.js`];
		expect(alias).toBeDefined();
		expect(alias.from).toBe(`../../patches/dev-ops/${id}.js`);
		const srcPath = resolve(frontend, alias.from);
		expect(existsSync(srcPath)).toBe(true);
		const source = readFileSync(srcPath, "utf8");
		expect(source).not.toMatch(/foundry(?!MarketplacePackaging)\w+JsonpFunction/);
		const sandbox = { self: {} as Record<string, [string[], object][]> };
		runInNewContext(source, sandbox);
		const registrations = sandbox.self[jsonpGlobal];
		expect(registrations).toHaveLength(1);
		expect(registrations[0][0]).toEqual([id]);
		const modules = registrations[0][1];
		for (const entry of id === "91423" ? ["107045", "699779"] : ["19"])
			expect(modules).toHaveProperty(entry);
	}
});
