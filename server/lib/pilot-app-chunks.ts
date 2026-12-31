import type { BundleAlias } from "./bundle-alias";

export const pilotAppPath = "/workspace/pilot-app";

export const pilotAppChunkHashes: Record<string, string> = {
	"94010": "1c10474fb23bc9839a1b18d20baa7d2f43765cb8e28eb90846c46c616176f7ca",
	"15692": "3728eb8002daecc36be67d17ca248ddac0e31fdfdb84c0fd6aa579c0e54139b4",
	"15861": "7ebda7f4d2620007417a30d300596ad9901d7ed39b18a57937bde707a4c89969",
};

const resourceTitle: BundleAlias = {
	from: "../../patches/walkthroughs-resource-title.js",
	replaces: [
		[
			"foundryAipAssistTutorialsAppJsonpFunction",
			"foundryPilotAppJsonpFunction",
		],
		['["94010", "56325", "23465"]', '["94010", "15692", "15861"]'],
		["563991:", "244170:"],
	],
};

export const pilotAppBundleAliases = (): Record<string, BundleAlias> =>
	Object.fromEntries(
		Object.values(pilotAppChunkHashes).map((hash) => [
			`${hash}.js`,
			resourceTitle,
		]),
	);
