import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { shellChunkBundleAliases, shellChunkHashes } from "../lib/shell-chunks";

const root = join(import.meta.dir, "..", "..");
const frontend = join(root, "bundles", "frontend");
const runtimeFile = join(frontend, "b47183eb8778ce857dac2b4cd22231473ab7bdf60416e15936c4e5ed082a768c.js");
const saveDialogHash = "9bc2e8006f1619de50b9e3879ea054db135478aa0d96617c025041e81687ed8f";

test("each rebuilt model studio chunk is served under the hash its runtime requests", () => {
	const aliases = shellChunkBundleAliases();
	const runtime = existsSync(runtimeFile) ? readFileSync(runtimeFile, "utf8") : null;
	for (const [id, hash] of Object.entries(shellChunkHashes["model-studio"])) {
		const { from } = aliases[`${hash}.js`];
		expect(from).toBe(`../../patches/model-studio/${id}.js`);
		const source = readFileSync(resolve(frontend, from), "utf8");
		expect(source).toContain(`self.foundryModelStudioAppJsonpFunction`);
		expect(source).toContain(`[["${id}"]`);
		if (runtime) expect(runtime).toContain(`${id}:"${hash}"`);
	}
});

test("the save resource dialog chunk registers the module the splash page imports", async () => {
	const source = readFileSync(join(root, "patches", "model-studio-save-dialog.js"), "utf8");
	const index = readFileSync(join(root, "server", "index.ts"), "utf8");
	expect(index).toContain(`"${saveDialogHash}.js": {\n\t\tfrom: "../../patches/model-studio-save-dialog.js"`);
	if (existsSync(runtimeFile)) expect(readFileSync(runtimeFile, "utf8")).toContain(`91180:"${saveDialogHash}"`);

	const pushed: unknown[][] = [];
	const self = { foundryModelStudioAppJsonpFunction: { push: (entry: unknown[]) => pushed.push(entry) } };
	new Function("self", source)(self);
	const [chunkIds, modules] = pushed[0] as [string[], Record<string, (e: unknown, t: object, a: unknown) => void>];
	expect(chunkIds).toEqual(["91180"]);

	const exportsObject: Record<string, () => unknown> = {};
	const required: number[] = [];
	const req = Object.assign((id: number) => {
		required.push(id);
		return {};
	}, {
		r: () => {},
		d: (target: Record<string, () => unknown>, getters: Record<string, () => unknown>) => {
			for (const [key, get] of Object.entries(getters)) Object.defineProperty(target, key, { get, enumerable: true });
		},
	});
	modules["78338"]({}, exportsObject, req);
	expect(typeof exportsObject.SaveResourceDialogContent).toBe("function");
	expect(required.sort()).toEqual([102227, 222255, 961093]);
});

test("the resource header title chunk registers ResourceTitleContainer under the model studio global", () => {
	const source = readFileSync(join(root, "patches", "model-studio-resource-title.js"), "utf8");
	const index = readFileSync(join(root, "server", "index.ts"), "utf8");
	expect(index).toContain(
		`"1c40ababba6eb2d375ceadf671de22b6b12cb9e7e69198d6a63237b8577799a6.js": {\n\t\tfrom: "../../patches/model-studio-resource-title.js"`,
	);
	expect(source).toContain(`["15861"]`);
	expect(source).toContain("244170:");
	expect(source).toContain("ResourceTitleContainer: () => ResourceTitleContainer");
	expect(source).not.toMatch(/foundry(?!ModelStudioApp)\w+JsonpFunction/);
});
