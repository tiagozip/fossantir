export const restrictedViewChunkHashes: Record<string, string> = {
	"65939": "b53ee2aecd8962b8788c1da974398650e97ccdb658c5532529b1e5ec26b6ad44",
};

export const restrictedViewBundleAliases = (): Record<string, { from: string }> => {
	const aliases: Record<string, { from: string }> = {};
	for (const [chunk, hash] of Object.entries(restrictedViewChunkHashes))
		aliases[`${hash}.js`] = { from: `../../patches/restricted-view/${chunk}.js` };
	return aliases;
};
