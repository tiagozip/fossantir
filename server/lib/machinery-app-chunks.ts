export const machineryAppChunkHashes: Record<string, string> = {
	"92449": "fc2fb9f00da214dc4194c056a3f4930a712e06ada156a9782ee8f6c43e1e62be",
};

export const machineryAppBundleAliases = (): Record<string, { from: string }> => {
	const aliases: Record<string, { from: string }> = {};
	for (const [chunk, hash] of Object.entries(machineryAppChunkHashes))
		aliases[`${hash}.js`] = { from: `../../patches/machinery-app/${chunk}.js` };
	return aliases;
};
