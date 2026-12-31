import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { shellChunkBundleAliases, shellChunkHashes } from "../lib/shell-chunks";

const patches = join(import.meta.dir, "..", "..", "patches", "object-monitoring");
const frontend = join(import.meta.dir, "..", "..", "bundles", "frontend");
const global = "foundryObjectsMonitoringAppJsonpFunction";
const chunk = (id: string) => readFileSync(join(patches, `${id}.js`), "utf8");

test("every rebuilt object monitoring chunk pushes its own id onto the app global", () => {
	const aliases = shellChunkBundleAliases();
	for (const [id, hash] of Object.entries(shellChunkHashes["object-monitoring"])) {
		expect(chunk(id).startsWith(`(self.${global}=self.${global}||[]).push([["${id}"]`)).toBe(true);
		expect(existsSync(resolve(frontend, aliases[`${hash}.js`].from))).toBe(true);
	}
});

test("the rebuilt chunks register executable notification and assist modules", () => {
	const self: Record<string, unknown> = {};
	for (const id of Object.keys(shellChunkHashes["object-monitoring"])) {
		runInNewContext(chunk(id), { self });
	}
	const registrations = self[global] as [string[], Record<string, unknown>][];
	expect(registrations).toHaveLength(4);
	const modules = Object.fromEntries(
		registrations.flatMap(([ids, factories]) => {
			expect(ids).toHaveLength(1);
			expect(Object.keys(shellChunkHashes["object-monitoring"])).toContain(ids[0]);
			for (const factory of Object.values(factories)) {
				expect(typeof factory).toBe("function");
			}
			return Object.entries(factories);
		}),
	);
	expect(typeof modules["107045"]).toBe("function");
	expect(typeof modules["19"]).toBe("function");
});
