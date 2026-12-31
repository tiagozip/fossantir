import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { shellChunkBundleAliases, shellChunkHashes } from "../lib/shell-chunks";

const patches = join(import.meta.dir, "..", "..", "patches", "ai-fde");
const shell = join(
	import.meta.dir,
	"..",
	"..",
	"bundles",
	"frontend",
	"c3a03945b2e0ad60f7095822dce9d64fe2fddd0b519d607cf83706766bf7bbea.js",
);

const expected: Record<string, [string, string][]> = {
	"96855": [["200814", "NotificationListener"]],
	"57735": [["90529", "FavoriteSections"]],
	"53707": [["296398", "WalkthroughPanelWrapper"]],
	"54748": [["776396", "WalkthroughEntryInternal"]],
	"60388": [
		["630028", "AIPAssistWrapperInternal"],
		["345681", "AipAssistRefactor"],
	],
};

test("every ai-fde shell chunk is aliased to a patch that pushes its own id", () => {
	const chunks = shellChunkHashes["ai-fde"];
	expect(Object.keys(chunks).sort()).toEqual(Object.keys(expected).sort());
	for (const [chunk, hash] of Object.entries(chunks)) {
		const file = join(patches, `${chunk}.js`);
		expect(existsSync(file)).toBe(true);
		expect(readFileSync(file, "utf8")).toStartWith(
			`(self.foundryAiFdeAppJsonpFunction=self.foundryAiFdeAppJsonpFunction||[]).push([["${chunk}"]`,
		);
		expect(shellChunkBundleAliases()[`${hash}.js`].from).toBe(`../../patches/ai-fde/${chunk}.js`);
	}
});

test("each patch defines the module and export the shell script binds", () => {
	const source = existsSync(shell) ? readFileSync(shell, "utf8") : "";
	for (const [chunk, modules] of Object.entries(expected)) {
		const patch = readFileSync(join(patches, `${chunk}.js`), "utf8");
		for (const [id, name] of modules) {
			expect(patch).toContain(`${id}:(e,t,r)=>`);
			expect(patch).toContain(`${name}:()=>`);
			if (!source) continue;
			expect(source).toContain(`r.bind(r,${id})`);
			expect(source).toContain(name);
		}
	}
});

test("the patched modules export renderable components", () => {
	for (const [chunk, modules] of Object.entries(expected)) {
		const self: Record<string, unknown[]> = {};
		new Function("self", readFileSync(join(patches, `${chunk}.js`), "utf8"))(self);
		const [[ids, factories]] = self.foundryAiFdeAppJsonpFunction as [
			[string[], Record<string, (m: unknown, x: Record<string, unknown>, r: unknown) => void>],
		];
		expect(ids).toEqual([chunk]);
		for (const [id, name] of modules) {
			const exports: Record<string, unknown> = {};
			const require = Object.assign(() => undefined, {
				r: () => undefined,
				d: (target: Record<string, unknown>, getters: Record<string, () => unknown>) => {
					for (const [key, get] of Object.entries(getters)) target[key] = get();
				},
			});
			factories[id]({}, exports, require);
			const component = exports[name] as (props: { children?: string }) => unknown;
			expect(typeof component).toBe("function");
			expect(component({ children: "x" }) ?? null).toBe(
				name === "AIPAssistWrapperInternal" ? "x" : null,
			);
		}
	}
});
