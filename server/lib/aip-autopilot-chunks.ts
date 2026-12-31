export const aipAutopilotChunkHashes: Record<string, string> = {
	"90508": "09c3200a9720fe57f1c11232ae8d96f8f571736a804409a72945dc32ff0a0bbd",
	"30477": "9282b1776f6651359189faf636e5a61320a253146296d7ff74bcbc5570abc1bc",
	"69881": "5b221799f7311a4f31e5c875e7f14ecc3586f1b0947c7e1ed9ce72601be522b0",
	"43384": "bf92238debedf31bb53008ccec79b168012196093bbb442d48d9d2f4ff8f0709",
};

export const aipAutopilotBundleAliases = (): Record<string, { from: string }> => {
	const aliases: Record<string, { from: string }> = {};
	for (const [chunk, hash] of Object.entries(aipAutopilotChunkHashes))
		aliases[`${hash}.js`] = { from: `../../patches/aip-autopilot/${chunk}.js` };
	return aliases;
};
