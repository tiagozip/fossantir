import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { shellChunkBundleAliases, shellChunkHashes } from "../lib/shell-chunks";

const root = join(import.meta.dir, "..", "..");

test("every data-ingestion-app chunk alias points at a patch that pushes its chunk id", () => {
	const chunks = shellChunkHashes["data-ingestion-app"];
	expect(Object.keys(chunks).sort()).toEqual(["53707", "54748", "57735", "58520", "91423", "92582", "96855"]);
	const aliases = shellChunkBundleAliases();
	for (const [chunk, hash] of Object.entries(chunks)) {
		expect(aliases[`${hash}.js`].from).toBe(`../../patches/data-ingestion-app/${chunk}.js`);
		const self = loadChunk(chunk);
		expect(self.foundryDataIngestionAppJsonpFunction?.[0]?.[0]).toEqual([chunk]);
	}
});

type Factory = (module: unknown, exports: Record<string, unknown>, require: unknown) => void;
const loadChunk = (chunk: string) => {
	const self: { foundryDataIngestionAppJsonpFunction?: [string[], Record<number, Factory>][] } = {};
	const path = join(root, "patches", "data-ingestion-app", `${chunk}.js`);
	runInNewContext(readFileSync(path, "utf8"), { self }, { filename: path });
	return self;
};

test("the splash module uses the shipped page layout and magritte clients", () => {
	const self = loadChunk("58520");
	const factory = self.foundryDataIngestionAppJsonpFunction?.[0]?.[1][198373];
	const imports = new Set<number>();
	const createElement = (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children });
	const layout = Symbol("layout");
	const require = Object.assign((id: number) => {
		imports.add(id);
		if (id === 222255) return { createElement };
		if (id === 569243) return { R: layout };
		return {};
	}, {
		r: () => {},
		d: (exports: object, getters: Record<string, () => unknown>) => {
			for (const [name, get] of Object.entries(getters)) Object.defineProperty(exports, name, { get });
		},
	});
	const exports: { SplashPage?: () => ReturnType<typeof createElement> } = {};
	expect(factory).toBeFunction();
	factory?.({}, exports, require);
	expect(exports.SplashPage?.()).toMatchObject({ type: layout, props: { tab: "splash" } });
	expect(imports.has(835627)).toBe(true);
	expect(imports.has(189950)).toBe(true);
});

test("the app runtime maps chunk 58520 to the aliased hash", () => {
	const runtime = join(root, "bundles", "frontend", "95cb7c2f9f2ab91c30e5be5f3e462710bd1e6fc0dee39f1af15dfd809549c727.js");
	if (!existsSync(runtime)) return;
	expect(readFileSync(runtime, "utf8")).toContain(`58520:"${shellChunkHashes["data-ingestion-app"]["58520"]}"`);
});
