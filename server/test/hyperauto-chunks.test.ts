import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { shellChunkBundleAliases, shellChunkHashes } from "../lib/shell-chunks";

test("hyperauto shell chunks alias to patch files that exist", () => {
	const aliases = shellChunkBundleAliases();
	for (const [chunk, hash] of Object.entries(shellChunkHashes.hyperauto)) {
		const alias = aliases[`${hash}.js`];
		expect(alias?.from).toBe(`../../patches/hyperauto/${chunk}.js`);
		expect(existsSync(join(import.meta.dir, "../../patches/hyperauto", `${chunk}.js`))).toBe(true);
	}
	expect(Object.keys(shellChunkHashes.hyperauto).sort()).toEqual(["86019", "92582", "96855"]);
});
