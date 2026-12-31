import { open, realpath, rm } from "node:fs/promises";

const [referencePath, currentPath, outputPath] = process.argv.slice(2);
if (!referencePath || !currentPath) {
	console.error("usage: bun scripts/graph-menu-diff.mjs <reference.png> <current.png> [diff.png]");
	process.exit(1);
}

const dependencies = await Promise.all([import("pixelmatch"), import("pngjs")]).catch(() => undefined);
if (!dependencies) {
	console.error("pixel comparison needs optional packages: bun add --no-save pixelmatch pngjs");
	process.exit(1);
}
const [{ default: pixelmatch }, { PNG }] = dependencies;

const read = async (path) => PNG.sync.read(Buffer.from(await Bun.file(path).arrayBuffer()));
const reference = await read(referencePath);
const current = await read(currentPath);
if (reference.width !== current.width || reference.height !== current.height) {
	console.error(`image sizes differ: ${reference.width}x${reference.height} and ${current.width}x${current.height}`);
	process.exit(1);
}

const diff = new PNG({ width: reference.width, height: reference.height });
const differing = pixelmatch(reference.data, current.data, diff.data, reference.width, reference.height, { threshold: 0.1 });
const percent = (differing / (reference.width * reference.height)) * 100;
const summary = JSON.stringify({ width: reference.width, height: reference.height, differing, percent: Number(percent.toFixed(4)) });
if (outputPath) {
	const outputTarget = await realpath(outputPath).catch(() => undefined);
	const inputs = await Promise.all([referencePath, currentPath].map((path) => realpath(path)));
	if (outputTarget && inputs.includes(outputTarget)) throw new Error("output must not overwrite an input image");
	const output = await open(outputPath, "wx");
	try {
		await output.writeFile(PNG.sync.write(diff));
	} catch (error) {
		await output.close();
		await rm(outputPath, { force: true });
		throw error;
	}
	await output.close();
}
console.log(summary);
