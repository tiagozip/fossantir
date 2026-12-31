import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { rewriteAlias } from "../lib/bundle-alias";
import {
	developerBranchingBundleAliases,
	developerBranchingChunkHashes,
} from "../lib/developer-branching-chunks";

const frontend = join(import.meta.dir, "..", "..", "bundles", "frontend");
const runtime = "3a99a7cd1086ebb4e0c42c5c765526e4fa3773d24459f10255db9c4d21068b74.js";
const jsonpGlobal = "foundryChangeManagementAppJsonpFunction";

test("developer-branching aliases rewrite missing shell chunks from captured bundles", () => {
	const runtimePath = join(frontend, runtime);
	if (existsSync(runtimePath))
		expect(readFileSync(runtimePath, "utf8")).toContain(jsonpGlobal);
	const aliases = developerBranchingBundleAliases();
	for (const [id, hash] of Object.entries(developerBranchingChunkHashes)) {
		const alias = aliases[`${hash}.js`];
		expect(alias).toBeDefined();
		expect(existsSync(join(frontend, `${hash}.js`))).toBe(false);
		const srcPath = join(frontend, alias.from);
		if (!existsSync(srcPath)) continue;
		const rewritten = rewriteAlias(readFileSync(srcPath, "utf8"), alias, "");
		expect(rewritten).toContain(`self.${jsonpGlobal}`);
		expect(rewritten).toContain(`[["${id}"]`);
	}
});
