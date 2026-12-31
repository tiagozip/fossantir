import type { BundleAlias } from "./bundle-alias";

export const developerConsoleChunkHashes: Record<string, string> = {
	"86019": "dac785bc711f3983b8aafd15408939c54ea68b2445f310443d59aa607f35f9c2",
	"96855": "dcc4956ddd19104142a759d9579a51dfbd54d953ef6188bedc9fd72e010e3010",
	"92582": "3e311d270666f3e7c232b5a4c5bc325bb8a012ea490ce1ce40697680dba8cfc2",
	"72489": "49a877c2940238df859b231997a97973ea15dd67fcdb3a4701e7817475b92748",
	"15692": "3728eb8002daecc36be67d17ca248ddac0e31fdfdb84c0fd6aa579c0e54139b4",
	"76995": "4b38b176b321f0a4e1b305b772f88084e4c58ec249ec328096cf86001b704e56",
};

const developerConsoleEntry = "f98b0af69296a202abb41b441b55113d5005e470242ca59fa2eb9d11d6b31629.js";

export const developerConsoleBundleAliases = (): Record<string, BundleAlias> => ({
	[developerConsoleEntry]: {
		from: developerConsoleEntry,
		force: true,
		replace: [
			'zp=()=>{let[e,t]=(0,tr.useState)("applications")',
			'zp=()=>{let[e,t]=(0,tr.useState)(()=>new URLSearchParams(location.search).get("tab")==="standalone-oauth-clients"?"standalone-oauth-clients":"applications")',
		],
	},
	[`${developerConsoleChunkHashes["86019"]}.js`]: {
		from: "../../patches/compute-module/91423.js",
		replaces: [
			[
				"foundryComputeModuleAppJsonpFunction",
				"foundryDevConsoleAppJsonpFunction",
			],
			['[["91423"]', '[["86019"]'],
		],
	},
	[`${developerConsoleChunkHashes["96855"]}.js`]: {
		from: "../../patches/compute-module/96855.js",
		replace: [
			"foundryComputeModuleAppJsonpFunction",
			"foundryDevConsoleAppJsonpFunction",
		],
	},
	[`${developerConsoleChunkHashes["92582"]}.js`]: {
		from: "../../patches/compute-module/92582.js",
		replace: [
			"foundryComputeModuleAppJsonpFunction",
			"foundryDevConsoleAppJsonpFunction",
		],
	},
	[`${developerConsoleChunkHashes["72489"]}.js`]: {
		from: "../../patches/developer-console/72489.js",
	},
	[`${developerConsoleChunkHashes["15692"]}.js`]: {
		from: "../../patches/hyperauto-resource-title.js",
		replaces: [
			["foundryHyperautoAppJsonpFunction", "foundryDevConsoleAppJsonpFunction"],
			['["39788"]', '["15692","76995"]'],
			["497901:", "362946:"],
		],
	},
	[`${developerConsoleChunkHashes["76995"]}.js`]: {
		from: "../../patches/hyperauto-resource-title.js",
		replaces: [
			["foundryHyperautoAppJsonpFunction", "foundryDevConsoleAppJsonpFunction"],
			['["39788"]', '["15692","76995"]'],
			["497901:", "362946:"],
		],
	},
});
