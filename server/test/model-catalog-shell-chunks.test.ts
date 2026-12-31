import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { shellChunkBundleAliases, shellChunkHashes } from "../lib/shell-chunks";

const root = join(import.meta.dir, "..", "..");
const runtime = readFileSync(
	join(root, "bundles", "frontend", "41462b187e59397f91eec62c91717f5502a5f79efb2f48fd930794c27960f7d9.js"),
	"utf8",
);

describe("model catalog shell chunks", () => {
	test("each rebuilt chunk matches the runtime hash and pushes the expected modules", () => {
		const aliases = shellChunkBundleAliases();
		const entries = { "12877": "448872", "63993": "930565", "86019": "107045" };
		for (const [chunk, hash] of Object.entries(shellChunkHashes["model-catalog"])) {
			expect(runtime).toContain(`${chunk}:"${hash}"`);
			expect(aliases[`${hash}.js`].from).toBe(`../../patches/model-catalog/${chunk}.js`);
			const source = readFileSync(join(root, "patches", "model-catalog", `${chunk}.js`), "utf8");
			expect(source.startsWith("(self.foundryAipModelCatalogAppJsonpFunction=")).toBe(true);
			expect(source).toContain(`[["${chunk}"]`);
			const entry = entries[chunk as keyof typeof entries];
			if (entry) expect(source).toContain(`${entry}:`);
		}
	});
});
