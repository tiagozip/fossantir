import { join } from "node:path";

const fonts = [
	[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
	[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
	[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"],
] as const;

export const chatDetailFontCss = async () => (await Promise.all(fonts.map(async ([weight, hash]) => {
	const bytes = await Bun.file(join(import.meta.dir, `../../bundles/frontend/${hash}.woff2`)).arrayBuffer();
	return `@font-face{font-family:source-sans-pro;font-style:normal;font-weight:${weight};src:url(data:font/woff2;base64,${Buffer.from(bytes).toString("base64")}) format("woff2")}`;
}))).join("\n");
