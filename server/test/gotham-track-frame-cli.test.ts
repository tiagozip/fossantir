import { expect, test } from "bun:test";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const script = resolve(import.meta.dir, "../../scripts/gotham-track-frame-diff.tsx");
const run = (extra: Record<string, string> = {}) => Bun.spawnSync([process.execPath, script], { env: { ...process.env, TRACK_FRAME_REFERENCE: "", TRACK_FRAME_OUTPUT: "", TRACK_FRAME_BASELINE: "540baacb", ...extra }, stdout: "pipe", stderr: "pipe" });

const timeout = 240_000;

test("track frame CLI explains required reference and output arguments", () => {
	const result = run();
	expect(result.exitCode).not.toBe(0);
	expect(new TextDecoder().decode(result.stderr)).toContain("Set TRACK_FRAME_REFERENCE and TRACK_FRAME_OUTPUT");
}, timeout);

test("track frame CLI rejects unsafe baseline revisions before invoking git", () => {
	for (const baseline of ["--help", "main:path", "HEAD~1", "not-a-commit"]) {
		const result = run({ TRACK_FRAME_BASELINE: baseline });
		expect(result.exitCode).not.toBe(0);
		expect(new TextDecoder().decode(result.stderr)).toContain("TRACK_FRAME_BASELINE must be a Git commit hash");
	}
}, timeout);

const optionalPng = await import("pngjs").catch(() => undefined);
const optionalBrowser = await import("playwright").catch(() => undefined);
const optionalPixelmatch = await import("pixelmatch").catch(() => undefined);
const integration = (name: string, fn: () => Promise<void>) => (optionalPng && optionalBrowser && optionalPixelmatch ? test : test.skip)(name, fn, timeout);

integration("track frame CLI rejects invalid reference before creating output artifacts", async () => {
	const scratch = await mkdtemp(resolve(tmpdir(), "gotham-track-frame-invalid-"));
	try {
		const source = resolve(scratch, "reference.png");
		await Bun.write(source, "not a PNG");
		const output = resolve(scratch, "out");
		const result = Bun.spawnSync([process.execPath, script], { env: { ...process.env, TRACK_FRAME_REFERENCE: source, TRACK_FRAME_OUTPUT: output, TRACK_FRAME_BASELINE: "540baacb" }, stdout: "pipe", stderr: "pipe" });
		expect(result.exitCode).not.toBe(0);
		expect(new TextDecoder().decode(result.stderr)).toContain("Could not decode TRACK_FRAME_REFERENCE as PNG");
		expect(await access(output).then(() => true, () => false)).toBe(false);
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
});

integration("track frame CLI does not overwrite a reference PNG in its output directory", async () => {
	if (!optionalPng) throw new Error("PNG tools unavailable");
	const { PNG } = optionalPng;
	const scratch = await mkdtemp(resolve(tmpdir(), "gotham-track-frame-collision-"));
	try {
		const image = new PNG({ width: 1203, height: 616 });
		image.data.fill(255);
		const source = resolve(scratch, "before-default.png");
		const bytes = PNG.sync.write(image);
		await Bun.write(source, bytes);
		const result = Bun.spawnSync([process.execPath, script], { env: { ...process.env, TRACK_FRAME_REFERENCE: source, TRACK_FRAME_OUTPUT: scratch, TRACK_FRAME_BASELINE: "540baacb" }, stdout: "pipe", stderr: "pipe" });
		expect(result.exitCode).not.toBe(0);
		expect(new TextDecoder().decode(result.stderr)).toContain("Refusing to overwrite existing comparison output");
		expect(Buffer.from(await Bun.file(source).arrayBuffer()).equals(bytes)).toBe(true);
		expect(await access(resolve(scratch, "after-default.png")).then(() => true, () => false)).toBe(false);
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
});

integration("track frame CLI exclusively creates outputs after its preflight", async () => {
	if (!optionalPng) throw new Error("PNG tools unavailable");
	const { PNG } = optionalPng;
	const scratch = await mkdtemp(resolve(tmpdir(), "gotham-track-frame-race-"));
	try {
		const image = new PNG({ width: 1203, height: 616 });
		image.data.fill(255);
		const reference = resolve(scratch, "reference.png");
		await Bun.write(reference, PNG.sync.write(image));
		const output = resolve(scratch, "out");
		const invoke = async () => {
			const child = Bun.spawn([process.execPath, script], { env: { ...process.env, TRACK_FRAME_REFERENCE: reference, TRACK_FRAME_OUTPUT: output, TRACK_FRAME_BASELINE: "540baacb" }, stdout: "pipe", stderr: "pipe" });
			const [exitCode, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
			return { exitCode, stdout, stderr };
		};
		const results = await Promise.all([invoke(), invoke()]);
		expect(results.filter((result) => result.exitCode === 0)).toHaveLength(1);
		const failure = results.find((result) => result.exitCode !== 0);
		expect(failure?.stderr).toContain("Refusing to overwrite existing comparison output");
		const success = results.find((result) => result.exitCode === 0);
		expect(Object.keys(JSON.parse(success?.stdout ?? "{}").states)).toHaveLength(6);
		expect(PNG.sync.read(Buffer.from(await Bun.file(reference).arrayBuffer())).data.equals(image.data)).toBe(true);
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
});

integration("track frame CLI resolves app files when invoked outside the repository", async () => {
	if (!optionalPng) throw new Error("PNG tools unavailable");
	const { PNG } = optionalPng;
	const scratch = await mkdtemp(resolve(tmpdir(), "gotham-track-frame-cli-"));
	try {
		const image = new PNG({ width: 1203, height: 616 });
		image.data.fill(255);
		for (let y = 65; y < 72; y++) {
			for (let x = 160; x < 208; x++) image.data.set([49, 53, 62, 255], (y * image.width + x) * 4);
		}
		await Bun.write(resolve(scratch, "reference.png"), PNG.sync.write(image));
		const result = Bun.spawnSync([process.execPath, script], { cwd: tmpdir(), env: { ...process.env, TRACK_FRAME_REFERENCE: resolve(scratch, "reference.png"), TRACK_FRAME_OUTPUT: resolve(scratch, "out"), TRACK_FRAME_BASELINE: "d9cdf4088" }, stdout: "pipe", stderr: "pipe" });
		expect(result.exitCode).toBe(0);
		const output = JSON.parse(new TextDecoder().decode(result.stdout));
		expect(Object.keys(output.states).sort()).toEqual(["collapsed", "default", "focused", "narrow", "no-footer", "toolbar"]);
		expect(Object.keys(output.narrowRegions).sort()).toEqual(["leftWorkArea", "mapArea"]);
		expect(output.listWellChrome).toContainKeys(["before", "after"]);
		expect(output.searchFillChrome).toEqual({ before: 100, after: 0 });
		const searchDiff = PNG.sync.read(await readFile(resolve(scratch, "out/after-search-fill-diff.png")));
		expect({ width: searchDiff.width, height: searchDiff.height }).toEqual({ width: 48, height: 7 });
		const listDiff = PNG.sync.read(await readFile(resolve(scratch, "out/after-list-well-diff.png")));
		expect({ width: listDiff.width, height: listDiff.height }).toEqual({ width: 140, height: 120 });
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
});
