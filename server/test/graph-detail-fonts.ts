import type { Page } from "playwright";

const root = new URL("../../bundles/frontend/", import.meta.url);
const faces = [
	[400, "63597cf8ff61996a7b945498413fbf409d8eedf759d382cc67bedd370d7adb23"],
	[600, "a21d2ad8d5bb69e81d1f6fd0e3f84c27bd7bc5558ce6baadd520a913b26a9c11"],
	[700, "9853e7ee2f1807d61ea20cd49da857438509e4097c8e46cc417a79cd7ccb1885"],
] as const;

export const loadGraphDetailFonts = async (page: Page) => {
	const styles = await Promise.all(faces.map(async ([weight, hash]) => {
		const bytes = await Bun.file(new URL(`${hash}.woff2`, root)).arrayBuffer();
		return `@font-face{font-family:source-sans-pro;font-style:normal;font-weight:${weight};src:url(data:font/woff2;base64,${Buffer.from(bytes).toString("base64")}) format("woff2")}`;
	}));
	await page.addStyleTag({ content: styles.join("\n") });
	return page.evaluate(async () => {
		const loaded = await Promise.all([400, 600, 700].map((weight) => document.fonts.load(`${weight} 12px source-sans-pro`)));
		await document.fonts.ready;
		return loaded.map((fonts) => fonts.map((font) => ({ family: font.family, weight: font.weight, status: font.status })));
	});
};
