#!/usr/bin/env bun
import { decodeRaster } from "../../lib/raster";

const args = process.argv.slice(2);
const languages = args[args.indexOf("-l") + 1] ?? "";
if (!/^[a-z_+]+$/i.test(languages) || languages.split("+").some((language) => language.length < 3)) {
	console.error(`Failed loading language '${languages}'`);
	process.exit(1);
}
const raster = decodeRaster(new Uint8Array(await Bun.stdin.arrayBuffer()));
if (!raster) {
	console.error("Error in pixReadMem");
	process.exit(1);
}
const { width, height, rgba } = raster;
const ink = (x: number, y: number) => {
	const at = (y * width + x) * 4;
	return rgba[at + 3] > 0 && rgba[at] + rgba[at + 1] + rgba[at + 2] < 300;
};
const rowHasInk = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => ink(x, y)).some(Boolean));
const bands: Array<[number, number]> = [];
for (let y = 0; y < height; y++) {
	if (!rowHasInk[y]) continue;
	const last = bands.at(-1);
	if (last && last[1] === y - 1) last[1] = y;
	else bands.push([y, y]);
}
const rows = ["level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext"];
for (const [line, [top, bottom]] of bands.entries()) {
	const columnHasInk = Array.from({ length: width }, (_, x) => {
		for (let y = top; y <= bottom; y++) if (ink(x, y)) return true;
		return false;
	});
	const runs: Array<[number, number]> = [];
	for (let x = 0; x < width; x++) {
		if (!columnHasInk[x]) continue;
		const last = runs.at(-1);
		if (last && x - last[1] <= 3) last[1] = x;
		else runs.push([x, x]);
	}
	for (const [word, [left, right]] of runs.entries())
		rows.push(["5", "1", "1", "1", String(line + 1), String(word + 1), String(left), String(top), String(right - left + 1), String(bottom - top + 1), "92.5", `W${line + 1}${word + 1}`].join("\t"));
}
process.stdout.write(`${rows.join("\n")}\n`);
