export const mChunkHashes = {
	"73421": "b425f44de773e50586b131e093014d79997d3642a2da14d964ba0602a34ab5cf",
};

export const mCssChunkHashes = {
	"45126": "23c89101275520ef304c364f32ec3c158bf6530588ad16706b7b776ea8aeeea0",
};

export const mBundleAliases = (): Record<string, { from: string }> => {
	const aliases: Record<string, { from: string }> = {};
	for (const [chunk, hash] of Object.entries(mChunkHashes))
		aliases[`${hash}.js`] = { from: `../../patches/m/${chunk}.js` };
	for (const [chunk, hash] of Object.entries(mCssChunkHashes))
		aliases[`${hash}.css`] = { from: `../../patches/m/${chunk}.css` };
	return aliases;
};
