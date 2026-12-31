export const workflowLineageChunkHashes: Record<string, string> = {
	"96855": "8dec17b224fed7382155a5617198303bd6e6fe9cb99e3b9cc918e2cd883462e6",
	"92582": "868ed642b9a58f15c80b1b19b30c37374e0af5f9da74d012419d5a127d1449b1",
};

export const workflowLineageBundleAliases = (): Record<string, { from: string }> => {
	const aliases: Record<string, { from: string }> = {};
	for (const [chunk, hash] of Object.entries(workflowLineageChunkHashes))
		aliases[`${hash}.js`] = { from: `../../patches/workflow-lineage/${chunk}.js` };
	return aliases;
};
