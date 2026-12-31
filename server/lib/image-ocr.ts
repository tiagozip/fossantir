import { encodePng, type Raster } from "./raster";

export const extractImageText = async (raster: Raster, languages: string[]) => {
	const child = Bun.spawn([
		process.env.FOSSANTIR_TESSERACT ?? "tesseract",
		"stdin", "stdout", "-l", languages.join("+"), "--psm", "11", "tsv",
	], {
		stdin: encodePng(raster.rgba, raster.width, raster.height), stdout: "pipe", stderr: "pipe",
		env: { ...process.env, OMP_THREAD_LIMIT: "1" },
		timeout: 30000, killSignal: "SIGKILL",
	});
	const [tsv, error, exitCode] = await Promise.all([
		new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
	]);
	if (exitCode !== 0) throw new Error(error.slice(0, 1000));
	const words = tsv.trim().split("\n").slice(1).flatMap((row) => {
		const [level, , block, paragraph, line, , left, top, width, height, confidence, ...text] = row.split("\t");
		if (level !== "5" || !text.join("\t").trim()) return [];
		return [{
			line: `${block}/${paragraph}/${line}`,
			left: Number(left), top: Number(top), width: Number(width), height: Number(height),
			confidence: Math.max(0, Number(confidence) / 100), text: text.join("\t"),
		}];
	});
	const lines = new Map<string, typeof words>();
	for (const word of words) {
		const values = lines.get(word.line) ?? [];
		values.push(word);
		lines.set(word.line, values);
	}
	const blocks = [...lines.values()].map((values, index) => {
		const left = Math.min(...values.map((word) => word.left));
		const top = Math.min(...values.map((word) => word.top));
		return {
			id: `line-${index + 1}`, page: 0, blockType: "LAYOUT_TEXT",
			confidence: values.reduce((sum, word) => sum + word.confidence, 0) / values.length,
			geometry: { type: "boundingBox", boundingBox: {
				left, top,
				width: Math.max(...values.map((word) => word.left + word.width)) - left,
				height: Math.max(...values.map((word) => word.top + word.height)) - top,
			} },
			text: { type: "text", text: values.map((word) => word.text).join(" ") }, languages,
		};
	});
	return { text: blocks.map((block) => block.text.text).join("\n"), blocks };
};
