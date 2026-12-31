import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { controlPanelBundleAliases, controlPanelChunkHashes } from "../lib/control-panel-chunks";

const root = join(import.meta.dir, "..", "..");

test("control panel aliases point every missing chunk at a patch file", () => {
	const aliases = controlPanelBundleAliases();
	for (const [chunk, hash] of Object.entries(controlPanelChunkHashes)) {
		const alias = aliases[`${hash}.js`];
		expect(alias.from).toBe(`../../patches/control-panel/${chunk}.js`);
		const file = join(root, "patches", "control-panel", `${chunk}.js`);
		expect(existsSync(file)).toBe(true);
		const source = readFileSync(file, "utf8");
		expect(source).toContain("foundryControlPanelAppJsonpFunction");
		expect(source).toContain(`["${chunk}"]`);
	}
});

test("enrollment permissions chunk registers module 548509 with its export", () => {
	const source = readFileSync(join(root, "patches", "control-panel", "85858.js"), "utf8");
	const pushed: unknown[] = [];
	const self = { foundryControlPanelAppJsonpFunction: { push: (entry: unknown) => pushed.push(entry) } };
	new Function("self", source)(self);
	const [[chunks, modules]] = pushed as [[string[], Record<string, unknown>]];
	expect(chunks).toEqual(["85858"]);
	expect(typeof modules["548509"]).toBe("function");
	const runtime = runtimeMapEntry();
	if (runtime) expect(runtime).toBe(controlPanelChunkHashes["85858"]);
});

const runtimeMapEntry = () => {
	const file = join(root, "bundles", "frontend", "e43a5c1f5a051b4fbad314e2bf4d9ee131ae82e64becf9f23b09fca5173f6d7a.js");
	if (!existsSync(file)) return undefined;
	return readFileSync(file, "utf8").match(/85858:"([0-9a-f]{64})"/)?.[1];
};
