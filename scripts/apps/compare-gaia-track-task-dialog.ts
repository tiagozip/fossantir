#!/usr/bin/env bun
import { closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";

const [referencePath, beforePath, afterPath, outputDirectory] = process.argv.slice(2).map((path) => path && resolve(path));
if (!referencePath || !beforePath || !afterPath) {
	console.error("usage: bun scripts/apps/compare-gaia-track-task-dialog.ts <reference.png> <before.png> <after.png> [output-directory]");
	process.exit(1);
}
for (const path of [referencePath, beforePath, afterPath]) {
	if (!existsSync(path)) {
		console.error(`missing input: ${path}`);
		process.exit(1);
	}
}

let PNG: typeof import("pngjs").PNG;
let pixelmatch: typeof import("pixelmatch").default;
try {
	({ PNG } = await import("pngjs"));
	({ default: pixelmatch } = await import("pixelmatch"));
} catch {
	console.error("comparison tools are missing; run: bun add --no-save pixelmatch pngjs");
	process.exit(1);
}

const readPng = async (path: string) => {
	try {
		return PNG.sync.read(Buffer.from(await Bun.file(path).arrayBuffer()));
	} catch {
		console.error(`cannot read PNG: ${path}`);
		process.exit(1);
	}
};
const reference = await readPng(referencePath);
if (reference.width !== 812 || reference.height !== 588) {
	console.error(`reference must be 812x588, received ${reference.width}x${reference.height}`);
	process.exit(1);
}

const scaleNearest = (source: InstanceType<typeof PNG>) => {
	const target = new PNG({ width: reference.width, height: reference.height });
	for (let y = 0; y < target.height; y++) {
		for (let x = 0; x < target.width; x++) {
			const sourceX = Math.min(source.width - 1, Math.floor((x * source.width) / target.width));
			const sourceY = Math.min(source.height - 1, Math.floor((y * source.height) / target.height));
			const sourceOffset = 4 * (sourceY * source.width + sourceX);
			const targetOffset = 4 * (y * target.width + x);
			for (let channel = 0; channel < 4; channel++) target.data[targetOffset + channel] = source.data[sourceOffset + channel];
		}
	}
	return target;
};

const [before, after] = await Promise.all([readPng(beforePath), readPng(afterPath)]);
const outputPaths = outputDirectory
	? ["before-scaled.png", "before-diff.png", "after-scaled.png", "after-diff.png"].map((name) => resolve(outputDirectory, name))
	: [];
for (const path of outputPaths) {
	if ([referencePath, beforePath, afterPath].includes(path) || lstatSync(path, { throwIfNoEntry: false })) {
		console.error(`output would overwrite an input or existing file: ${path}`);
		process.exit(1);
	}
}
const created: Array<{ path: string; dev: number; ino: number }> = [];
const rollback = () => {
	for (const file of created.reverse()) {
		const current = statSync(file.path, { throwIfNoEntry: false });
		if (current?.dev === file.dev && current.ino === file.ino) rmSync(file.path, { force: true });
	}
};
const writeOutput = (path: string, data: Buffer) => {
	let fd: number | undefined;
	try {
		fd = openSync(path, "wx");
		const identity = fstatSync(fd);
		created.push({ path, dev: identity.dev, ino: identity.ino });
		writeFileSync(fd, data);
	} catch {
		if (fd !== undefined) closeSync(fd);
		fd = undefined;
		rollback();
		console.error(`cannot write comparison output without overwriting: ${path}`);
		process.exit(1);
	} finally {
		if (fd !== undefined) closeSync(fd);
	}
};
const score = (label: string, path: string, source: InstanceType<typeof PNG>) => {
	const scaled = scaleNearest(source);
	const diff = new PNG({ width: reference.width, height: reference.height });
	const pixels = pixelmatch(reference.data, scaled.data, diff.data, reference.width, reference.height, { threshold: 0.1 });
	const percent = (pixels * 100) / (reference.width * reference.height);
	if (outputDirectory) {
		mkdirSync(outputDirectory, { recursive: true });
		writeOutput(resolve(outputDirectory, `${label}-scaled.png`), PNG.sync.write(scaled));
		writeOutput(resolve(outputDirectory, `${label}-diff.png`), PNG.sync.write(diff));
	}
	return { label, input: basename(path), width: source.width, height: source.height, differentPixels: pixels, percent: Number(percent.toFixed(4)) };
};

const report = {
	reference: { input: basename(referencePath), width: reference.width, height: reference.height },
	threshold: 0.1,
	registration: "nearest-neighbor-full-image",
	before: score("before", beforePath, before),
	after: score("after", afterPath, after),
	warning: "Generic light Map Shape action dialog proxy; not a Gaia live-tracks task-dialog parity score.",
};
console.log(JSON.stringify(report, null, 2));
if (outputDirectory) console.error(`wrote diagnostics to ${resolve(outputDirectory)}`);
