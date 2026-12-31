import { expect, test } from "bun:test";
import { mkdtemp, open, rename, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { cropPixels, pixelPercent, removeTrackedFiles, type TrackedFile, writeTrackedFile } from "../../scripts/gotham-track-frame-pixels";

const image = { width: 3, height: 2, data: Uint8Array.from(Array.from({ length: 24 }, (_, index) => index)) };

test("frame pixel crops preserve row registration and leave source data untouched", () => {
	const crop = cropPixels(image, { x: 1, y: 0, width: 2, height: 2 });
	expect([...crop.data]).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 16, 17, 18, 19, 20, 21, 22, 23]);
	expect(crop.width).toBe(2);
	expect(crop.height).toBe(2);
	crop.data[0] = 255;
	expect(image.data[4]).toBe(4);
});

test("frame pixel crops reject invalid input instead of silently registering outside pixels", () => {
	expect(() => cropPixels(image, { x: 2, y: 0, width: 2, height: 1 })).toThrow("outside");
	expect(() => cropPixels(image, { x: -1, y: 0, width: 1, height: 1 })).toThrow("outside");
	expect(() => cropPixels(image, { x: 0.5, y: 0, width: 1, height: 1 })).toThrow("integers");
	expect(() => cropPixels({ ...image, data: new Uint8Array(2) }, { x: 0, y: 0, width: 1, height: 1 })).toThrow("RGBA");
});

test("frame pixel outputs are tracked before writing and preserve existing files", async () => {
	const scratch = await mkdtemp(resolve(tmpdir(), "gotham-track-pixels-"));
	try {
		const created: TrackedFile[] = [];
		const fresh = resolve(scratch, "fresh.png");
		await writeTrackedFile(fresh, Uint8Array.from([1, 2, 3]), created, open);
		expect(created.map((file) => file.path)).toEqual([fresh]);
		expect([...new Uint8Array(await Bun.file(fresh).arrayBuffer())]).toEqual([1, 2, 3]);
		const existing = resolve(scratch, "existing.png");
		await Bun.write(existing, "keep");
		await expect(writeTrackedFile(existing, Uint8Array.from([4]), created, open)).rejects.toThrow("Refusing to overwrite");
		expect(await Bun.file(existing).text()).toBe("keep");
		await removeTrackedFiles(created);
		expect(await Bun.file(fresh).exists()).toBe(false);
		expect(await Bun.file(existing).text()).toBe("keep");
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
});

test("frame pixel outputs reject dangling symlinks without changing their target", async () => {
	const scratch = await mkdtemp(resolve(tmpdir(), "gotham-track-pixels-link-"));
	try {
		const created: TrackedFile[] = [];
		const target = resolve(scratch, "missing.png");
		const path = resolve(scratch, "output.png");
		await symlink(target, path);
		await expect(writeTrackedFile(path, Uint8Array.from([1]), created, open)).rejects.toThrow("Refusing to overwrite");
		expect(created).toEqual([]);
		expect(await Bun.file(target).exists()).toBe(false);
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
});

test("frame pixel outputs track a newly created partial before a write failure", async () => {
	const scratch = await mkdtemp(resolve(tmpdir(), "gotham-track-pixels-fail-"));
	try {
		const created: TrackedFile[] = [];
		const path = resolve(scratch, "partial.png");
		const failingOpen: typeof open = async (...args: Parameters<typeof open>) => {
			const file = await open(...args);
			return Object.assign(file, { writeFile: async () => { throw new Error("write failed"); } });
		};
		await expect(writeTrackedFile(path, Uint8Array.from([1]), created, failingOpen)).rejects.toThrow("write failed");
		expect(created.map((file) => file.path)).toEqual([path]);
		const other = resolve(scratch, "replacement.png");
		await Bun.write(other, "replacement");
		await rename(other, path);
		await removeTrackedFiles(created);
		expect(await Bun.file(path).text()).toBe("replacement");
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
});

test("frame pixel percentages use the actual crop area and reject impossible counts", () => {
	expect(pixelPercent(0, 140, 120)).toBe(0);
	expect(pixelPercent(16800, 140, 120)).toBe(100);
	expect(pixelPercent(2353, 650, 200)).toBe(1.81);
	expect(() => pixelPercent(2, 1, 1)).toThrow("Invalid");
	expect(() => pixelPercent(0, 0, 1)).toThrow("Invalid");
});
