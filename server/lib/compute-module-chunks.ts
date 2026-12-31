export const computeModuleChunkHashes: Record<string, string> = {
	"96855": "00ec41a6f416252e7f44901759b503e72308de5217fac52d62b1901bca37095f",
	"91423": "be1255eac9ba5327d94a1030114f193c925acdaaa0ac07e3d8ddb4aee6061014",
	"92582": "bd7b96e49902783d32559f7e8627da4fcc9c9816d75d13298d567fb29dd8eb59",
	"38008": "739863322d990fe11947299db2b6bc9b430b859ff24506f2decde59e33576dac",
	"95047": "a94c8f0949ca220f7f42c62801773ce2dfb5f97088006d2d36b7fcb75c15b683",
	"3900": "6916a1f6df54adf056ae8eeb0671d437b48bfd3d83e7fa6e118194473fd3b47d",
	"94010": "f8f26ecd769e7b02e1c5a835edf2ea1370aa506debbb266483392e3a4b181980",
	"9662": "75bcc08b03d14dd391cca2b2d8633feaecc0407935a3492eb9f5b4bb742d7b49",
	"39788": "440fc462f203e1135961b70be89774060ff3689c7b9f8532e22e766c47be97c0",
	"48714": "5ca929573e51ba82984eca9ce9cb294d5c7aa6f04d95ce3a2a65c0fee1d0ddf4",
	"43554": "993aefb09b756607a458a1118e1d3abb9bfe14e7d722d555c55a57629dc27624",
	"45360": "48daf99890226dde370e5add16dc8f40ce29b45159e0eb40a27186b9354732d8",
};

export const computeModuleBundleAliases = (): Record<string, { from: string }> => {
	const aliases: Record<string, { from: string }> = {};
	for (const [chunk, hash] of Object.entries(computeModuleChunkHashes))
		aliases[`${hash}.js`] = { from: `../../patches/compute-module/${chunk}.js` };
	return aliases;
};
