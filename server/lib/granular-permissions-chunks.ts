import { resolve } from "node:path";
import type { BundleAlias } from "./bundle-alias.ts";

const PATCHES_ROOT = resolve(import.meta.dir, "..", "..", "patches");
const computeModulePatch = (name: string) =>
	resolve(PATCHES_ROOT, "compute-module", name);
const granularPermissionsPatch = (name: string) =>
	resolve(PATCHES_ROOT, "granular-permissions", name);

const COMPUTE_MODULE_JSONP = "foundryComputeModuleAppJsonpFunction";
const GRANULAR_PERMISSIONS_JSONP = "foundryGranularPermissionsAppJsonpFunction";

export const granularPermissionsChunkHashes = {
	91423: "a0ec96b84581560e3890316f8dea68f8b352c674920ed5043855ceae065064a5",
	96855: "ef36333c20f83a9c7d8b305e92d53e958b43b56a11cdce0029643629f734c7c8",
	92582: "ad1bf2cfb80950a4011d3cf338a244797279836cf718af71e4bb9296ccdc160c",
	24618: "80a3685e3a64a589ff13628ab74d6a4672a114185cafbb8041979a7590031d46",
	19912: "e8a62ef1b448c1583afdd938e252ec49699d5acd0745be44567184f3f61e75bf",
} as const;

export function granularPermissionsBundleAliases(): Record<
	string,
	BundleAlias
> {
	return {
		[`${granularPermissionsChunkHashes[91423]}.js`]: {
			from: computeModulePatch("91423.js"),
			replaces: [[COMPUTE_MODULE_JSONP, GRANULAR_PERMISSIONS_JSONP]],
		},
		[`${granularPermissionsChunkHashes[96855]}.js`]: {
			from: computeModulePatch("96855.js"),
			replaces: [[COMPUTE_MODULE_JSONP, GRANULAR_PERMISSIONS_JSONP]],
		},
		[`${granularPermissionsChunkHashes[92582]}.js`]: {
			from: computeModulePatch("92582.js"),
			replaces: [[COMPUTE_MODULE_JSONP, GRANULAR_PERMISSIONS_JSONP]],
		},
		[`${granularPermissionsChunkHashes[24618]}.js`]: {
			from: granularPermissionsPatch("24618.js"),
		},
		[`${granularPermissionsChunkHashes[19912]}.js`]: {
			from: granularPermissionsPatch("19912.js"),
		},
	};
}
