import type { BundleAlias } from "./bundle-alias";

const applicationPortalJsonp = "foundryApplicationPortalAppJsonpFunction";
const developerBranchingJsonp = "foundryChangeManagementAppJsonpFunction";

export const developerBranchingChunkHashes: Record<string, string> = {
	"6035": "5cbbaa5769c6c4b8ae1f1561cdc84e8f5706256413f4a182ba7f49fad056a78a",
	"96855": "5024968168cdfba05f0ad0ecf1acbaca38cb54d728e648ad7a29422e6bf4d772",
	"92582": "2dc68f2b5b897e3455501f6dc76023b9d66b22d68ef459cbfec4e836ba7134c9",
};

export const developerBranchingBundleAliases = (): Record<
	string,
	BundleAlias
> => ({
	[`${developerBranchingChunkHashes["6035"]}.js`]: {
		from: "8a54e835079f3bd50034b15581101b1dccbe4e10650aa97b6881f0b63cf0274b.js",
		replaces: [
			[applicationPortalJsonp, developerBranchingJsonp],
			['[["86019"],', '[["6035"],'],
		],
	},
	[`${developerBranchingChunkHashes["96855"]}.js`]: {
		from: "6c3892331bfa1f8849ea5f55db2d3f40221963902f35604ad9dd6a3cfffc9ada.js",
		replace: [applicationPortalJsonp, developerBranchingJsonp],
	},
	[`${developerBranchingChunkHashes["92582"]}.js`]: {
		from: "3af6905e5a433dd3c56ebf6d7b40a0d397311877b77568f2bec58d65ec9a5ccc.js",
		replace: [applicationPortalJsonp, developerBranchingJsonp],
	},
});
