import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { rewriteAlias } from "../lib/bundle-alias";
import {
	granularPermissionsBundleAliases,
	granularPermissionsChunkHashes,
} from "../lib/granular-permissions-chunks";

const frontend = join(import.meta.dir, "..", "..", "bundles", "frontend");
const jsonpGlobal = "foundryGranularPermissionsAppJsonpFunction";

test("granular-permissions-app aliases rewrite missing shell and restricted-view chunks", () => {
	const aliases = granularPermissionsBundleAliases();
	for (const [id, hash] of Object.entries(granularPermissionsChunkHashes)) {
		const alias = aliases[`${hash}.js`];
		expect(alias).toBeDefined();
		expect(existsSync(join(frontend, `${hash}.js`))).toBe(false);
		const srcPath = isAbsolute(alias.from)
			? alias.from
			: join(frontend, alias.from);
		expect(existsSync(srcPath)).toBe(true);
		const raw = readFileSync(srcPath, "utf8");
		const rewritten =
			alias.replace || alias.replaces ? rewriteAlias(raw, alias, "") : raw;
		expect(rewritten).toContain(jsonpGlobal);
		expect(rewritten).toContain(`"${id}"`);
	}
});
