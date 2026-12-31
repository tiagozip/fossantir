import { lstat, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const rectangle = (value, image) => {
	if (!Array.isArray(value) || value.length !== 4 || value.some((n) => !Number.isInteger(n) || n < 0)) throw new Error("A crop must be [x, y, width, height] with nonnegative integers");
	const [x, y, width, height] = value;
	if (!width || !height || x + width > image.width || y + height > image.height) throw new Error("Crop is empty or outside the image");
	return { x, y, width, height };
};

export const compare = async (configPath, output, dependencies) => {
	const { pixelmatch, PNG } = dependencies;
	const config = JSON.parse(await readFile(configPath, "utf8"));
	if (!config || typeof config !== "object") throw new Error("Config must be an object");
	const paths = [config.reference, config.before, config.after];
	if (paths.some((path) => typeof path !== "string" || !path.trim())) throw new Error("reference, before and after must be nonempty PNG paths");
	const regions = config.regions;
	if (!Array.isArray(regions) || !regions.length) throw new Error("regions must be a nonempty array");
	if (regions.some((region) => !region || typeof region !== "object" || typeof region.name !== "string" || !region.name.trim())) throw new Error("Every region requires a nonempty name");
	const inputs = await Promise.all(paths.map(async (path) => realpath(resolve(dirname(configPath), path))));
	const configInput = await realpath(configPath);
	const outputRoot = resolve(output);
	const targets = [...regions.flatMap((_, index) => [resolve(outputRoot, `${index}-before.png`), resolve(outputRoot, `${index}-after.png`)]), resolve(outputRoot, "results.json")];
	const protectedPaths = new Set([...inputs, configInput]);
	if (targets.some((path) => protectedPaths.has(path))) throw new Error("Output would overwrite a config or source image");
	const images = await Promise.all(inputs.map(async (path) => PNG.sync.read(await readFile(path))));
	const registered = regions.map((region) => {
		const rectangles = [region.reference, region.before, region.after].map((crop, i) => rectangle(crop, images[i]));
		const { width, height } = rectangles[0];
		if (rectangles.some((crop) => crop.width !== width || crop.height !== height)) throw new Error("Compared crops must have identical dimensions");
		return { region, rectangles, width, height };
	});
	await Promise.all(targets.map(async (path) => {
		const exists = await lstat(path).then(() => true).catch((error) => {
			if (error?.code === "ENOENT") return false;
			throw error;
		});
		if (exists) throw new Error(`Refusing to overwrite existing output: ${path}`);
	}));
	await mkdir(outputRoot, { recursive: true });
	const results = [];
	const created = [];
	try {
	for (const [index, { region, rectangles, width, height }] of registered.entries()) {
		const crops = rectangles.map(({ x, y }, i) => {
			const crop = new PNG({ width, height });
			PNG.bitblt(images[i], crop, x, y, width, height, 0, 0);
			return crop;
		});
		const scores = [];
		for (const [i, label] of ["before", "after"].entries()) {
			const diff = new PNG({ width, height });
			const pixels = pixelmatch(crops[0].data, crops[i + 1].data, diff.data, width, height, { threshold: 0.1 });
			const target = resolve(outputRoot, `${index}-${label}.png`);
			await writeFile(target, PNG.sync.write(diff), { flag: "wx" });
			created.push(target);
			scores.push({ pixels, percent: (100 * pixels) / (width * height) });
		}
		results.push({ name: region.name, width, height, before: scores[0], after: scores[1] });
	}
	const summary = resolve(outputRoot, "results.json");
	await writeFile(summary, JSON.stringify(results, null, 2), { flag: "wx" });
	created.push(summary);
	return results;
	} catch (error) {
		await Promise.all(created.map((path) => rm(path, { force: true })));
		throw error;
	}
};

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	const [config, output] = process.argv.slice(2);
	if (!config || !output) {
		console.log("Usage: bun scripts/graph-detail-diff.mjs regions.json output-directory");
	} else {
		const dependencies = await Promise.all([import("pixelmatch"), import("pngjs")]).catch(() => {
			throw new Error("Install optional comparison packages with bun add --no-save pixelmatch pngjs");
		});
		console.log(JSON.stringify(await compare(resolve(config), resolve(output), { pixelmatch: dependencies[0].default, PNG: dependencies[1].PNG }), null, 2));
	}
}
