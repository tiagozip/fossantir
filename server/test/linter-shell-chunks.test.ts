import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { shellChunkBundleAliases, shellChunkHashes } from "../lib/shell-chunks";

const root = join(import.meta.dir, "..", "..");

test("linter shell chunks register the lazy chrome entries", () => {
	const aliases = shellChunkBundleAliases();
	const chunks = shellChunkHashes.linter;
	const expected: Record<string, [string, string]> = {
		"107045": ["86019", "NotificationListener"],
		"699779": ["86019", "NotificationList"],
		"860364": ["76432", "AipAssistRefactor"],
		"19": ["92582", "AIPAssistWrapperInternal"],
		"922598": ["53707", "WalkthroughPanelWrapper"],
		"234451": ["57735", "FavoriteSections"],
		"981744": ["54748", "WalkthroughEntryInternal"],
	};
	const registered = new Map<string, Record<string, unknown>>();
	for (const [chunk, hash] of Object.entries(chunks)) {
		expect(aliases[`${hash}.js`]?.from).toBe(`../../patches/linter/${chunk}.js`);
		const source = readFileSync(join(root, "patches", "linter", `${chunk}.js`), "utf8");
		const queue: [string[], Record<string, unknown>][] = [];
		const self = { foundryLinterAppV2JsonpFunction: queue };
		runInNewContext(source, { self }, { timeout: 1000 });
		expect(Object.keys(self)).toEqual(["foundryLinterAppV2JsonpFunction"]);
		expect(queue).toHaveLength(1);
		const [[ids, modules]] = queue;
		expect(ids).toEqual([chunk]);
		registered.set(chunk, modules);
	}
	for (const [entry, [chunk, name]] of Object.entries(expected)) {
		const factory = registered.get(chunk)?.[entry];
		expect(typeof factory).toBe("function");
		expect(String(factory)).toContain(`${name}:()=>`);
	}
});
