import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	codeTemplatesBundleAliases,
	codeTemplatesChunkHashes,
} from "../lib/code-templates-chunks";

const patches = join(import.meta.dir, "..", "..", "patches", "code-templates");

test("every code templates chunk hash has a built chunk that pushes its own id", () => {
	for (const [chunk, hash] of Object.entries(codeTemplatesChunkHashes)) {
		const file = join(patches, `${chunk}.js`);
		expect(existsSync(file)).toBe(true);
		expect(readFileSync(file, "utf8")).toStartWith(
			`(self.foundryCodeTemplatesAppJsonpFunction=self.foundryCodeTemplatesAppJsonpFunction||[]).push([["${chunk}"]`,
		);
		expect(codeTemplatesBundleAliases()[`${hash}.js`].from).toBe(
			`../../patches/code-templates/${chunk}.js`,
		);
	}
});

test("the location dialog and example dialog chunks carry the modules the page asks for", () => {
	const dialog = readFileSync(join(patches, "64182.js"), "utf8");
	expect(dialog.length).toBeGreaterThan(100000);
	const examples = readFileSync(join(patches, "87921.js"), "utf8");
	expect(examples).toContain("41701:");
	expect(examples).toContain("TemplateExamplesDialog:()=>pq");
});

test("the css the chunk map names is served from a captured stylesheet", () => {
	const aliases = codeTemplatesBundleAliases();
	for (const [name, alias] of Object.entries(aliases)) {
		if (!name.endsWith(".css")) continue;
		expect(alias.from.endsWith(".css")).toBe(true);
	}
});
