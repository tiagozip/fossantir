import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	aipAutopilotBundleAliases,
	aipAutopilotChunkHashes,
} from "../lib/aip-autopilot-chunks";

const patches = join(import.meta.dir, "..", "..", "patches", "aip-autopilot");
const frontend = join(import.meta.dir, "..", "..", "bundles", "frontend");
const global = "foundryAipAutopilotAppJsonpFunction";

const chunk = (id: string) => readFileSync(join(patches, `${id}.js`), "utf8");

test("absent autopilot lazy chunks have stand-ins", () => {
	const aliases = aipAutopilotBundleAliases();
	for (const [id, hash] of Object.entries(aipAutopilotChunkHashes)) {
		expect(existsSync(join(patches, `${id}.js`))).toBe(true);
		expect(chunk(id)).toContain(`self.${global}`);
		expect(chunk(id)).toContain(`[["${id}"]`);
		expect(aliases[`${hash}.js`].from).toBe(
			`../../patches/aip-autopilot/${id}.js`,
		);
		expect(existsSync(resolve(frontend, aliases[`${hash}.js`].from))).toBe(
			true,
		);
	}
});

test("captured autopilot chunks are not shadowed", () => {
	const aliases = aipAutopilotBundleAliases();
	for (const hash of Object.values(aipAutopilotChunkHashes))
		expect(existsSync(join(frontend, `${hash}.js`))).toBe(false);

	expect(aliases["bc45d689210453350c84fca0b77c4192c4bf62b46f384ab923ab92c1fec5b837.js"]).toBeUndefined();
	expect(aliases["b46bbd079e3e04aa6028e71bf0b28e7c8dd92f50c7f2a42ec90334771fb6e5cf.js"]).toBeUndefined();
	expect(aliases["62938e411ecdda189ab3f1ddf202a794bcacadd4381e1e6ce3d90300e8c2c869.js"]).toBeUndefined();
});
