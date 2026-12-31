import type { BundleAlias } from "./bundle-alias";

export const devOpsChunkHashes: Record<string, string> = {
	"91423": "4e929ef7a243e82daca05be23e1aa6290a52a4397a50adb222edcf6e7b2cf695",
	"92582": "4f090527ec7c39031eb825c115012d7443ed214a78b582f374d1e81456342ba5",
};

export const devOpsBundleAliases = (): Record<string, BundleAlias> => {
	const aliases: Record<string, BundleAlias> = {};
	for (const [chunk, hash] of Object.entries(devOpsChunkHashes))
		aliases[`${hash}.js`] = {
			from: `../../patches/dev-ops/${chunk}.js`,
		};
	return aliases;
};
