import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { rewriteAlias } from "../lib/bundle-alias";
import {
	developerConsoleBundleAliases,
	developerConsoleChunkHashes,
} from "../lib/developer-console-chunks";

const frontend = join(import.meta.dir, "..", "..", "bundles", "frontend");
const jsonpGlobal = "foundryDevConsoleAppJsonpFunction";

test("developer-console aliases rewrite missing shell and guided-create chunks", () => {
	const aliases = developerConsoleBundleAliases();
	for (const [id, hash] of Object.entries(developerConsoleChunkHashes)) {
		const alias = aliases[`${hash}.js`];
		expect(alias).toBeDefined();
		expect(existsSync(join(frontend, `${hash}.js`))).toBe(false);
		const srcPath = join(frontend, alias.from);
		if (!existsSync(srcPath)) continue;
		const rewritten = rewriteAlias(readFileSync(srcPath, "utf8"), alias, "");
		expect(rewritten).toContain(jsonpGlobal);
		expect(rewritten).toContain(`"${id}"`);
	}
});
