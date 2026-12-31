export const controlPanelChunkHashes: Record<string, string> = {
	"85858": "4473e878992f31114243125f18276edffb5693abfdf2215504459179e50b9ff4",
};

export const controlPanelBundleAliases = (): Record<string, { from: string }> => {
	const aliases: Record<string, { from: string }> = {};
	for (const [chunk, hash] of Object.entries(controlPanelChunkHashes))
		aliases[`${hash}.js`] = { from: `../../patches/control-panel/${chunk}.js` };
	return aliases;
};
