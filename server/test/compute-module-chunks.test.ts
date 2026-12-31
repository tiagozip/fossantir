import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	computeModuleBundleAliases,
	computeModuleChunkHashes,
} from "../lib/compute-module-chunks";

const patches = join(import.meta.dir, "..", "..", "patches", "compute-module");
const frontend = join(import.meta.dir, "..", "..", "bundles", "frontend");
const global = "foundryComputeModuleAppJsonpFunction";

const chunk = (id: string) => readFileSync(join(patches, `${id}.js`), "utf8");

test("every absent compute module chunk has a stand-in that pushes its own id", () => {
	const aliases = computeModuleBundleAliases();
	for (const [id, hash] of Object.entries(computeModuleChunkHashes)) {
		expect(existsSync(join(patches, `${id}.js`))).toBe(true);
		expect(chunk(id)).toMatch(
			new RegExp(`^\\(self\\.${global}\\s*=\\s*self\\.${global}\\s*\\|\\|\\s*\\[\\]\\)\\.push\\(\\[\\s*\\["${id}"\\]`),
		);
		expect(aliases[`${hash}.js`].from).toBe(`../../patches/compute-module/${id}.js`);
		expect(existsSync(resolve(frontend, aliases[`${hash}.js`].from))).toBe(true);
	}
});

test("the stand-ins define the modules the compute module bundle binds", () => {
	expect(chunk("38008")).toContain("612061:");
	expect(chunk("38008")).toContain("ForwarderResourceConstraints");
	expect(chunk("38008")).toContain("TimeBasedReplicaOverrideConfiguration");
	expect(chunk("39788")).toContain("497901:");
	expect(chunk("39788")).toContain("ResourceTitleContainer");
	expect(chunk("95047")).toContain("795158:");
	expect(chunk("95047")).toContain("SaveResourceDialogContent");
});

test("the marketplace examples stand-in defines the card the landing page lazy loads", () => {
	expect(chunk("48714")).toContain("421632:");
	expect(chunk("48714")).toContain("MarketplaceExamplesCard");
});

test("the stand-ins are scoped to the compute module jsonp global", () => {
	for (const id of Object.keys(computeModuleChunkHashes))
		expect(chunk(id)).not.toMatch(/foundry(?!ComputeModule)\w+JsonpFunction/);
});
