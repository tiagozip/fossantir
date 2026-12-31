import { expect, test } from "bun:test";
import { link, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFrameOutput } from "../../scripts/gotham/chat-frame-output";

test("frame comparator output never overwrites references or earlier results", async () => {
	const root = await mkdtemp(join(tmpdir(), "chat-frame-output-"));
	try {
		const reference = join(root, "reference.png");
		await writeFile(reference, "reference");
		const output = await createFrameOutput(reference, join(root, "output"));
		await output.write("render.png", "first");
		await expect(output.write("render.png", "second")).rejects.toThrow();
		await expect(createFrameOutput(reference, join(root, "output"))).rejects.toThrow("output already exists");
		await expect(createFrameOutput(reference, reference)).rejects.toThrow();

		const hardlinked = join(root, "hardlinked");
		await Bun.write(join(hardlinked, ".keep"), "");
		await link(reference, join(hardlinked, "render.png"));
		await expect(createFrameOutput(reference, hardlinked)).rejects.toThrow("output aliases the reference image");

		const symlinked = join(root, "symlinked");
		await Bun.write(join(symlinked, ".keep"), "");
		await symlink(reference, join(symlinked, "diff.png"));
		await expect(createFrameOutput(reference, symlinked)).rejects.toThrow();
		expect(await Bun.file(reference).text()).toBe("reference");

		const staged = await createFrameOutput(reference, join(root, "staged"));
		await staged.write("render.png", "created");
		await staged.write("diff.png", "created");
		await staged.rollback();
		expect(await Bun.file(join(root, "staged", "render.png")).exists()).toBe(false);
		expect(await Bun.file(join(root, "staged", "diff.png")).exists()).toBe(false);
		await writeFile(join(root, "staged", "overlay.png"), "competitor");
		await expect(staged.write("overlay.png", "ours")).rejects.toThrow();
		await staged.rollback();
		expect(await Bun.file(join(root, "staged", "overlay.png")).text()).toBe("competitor");
		const dangling = join(root, "dangling");
		await Bun.write(join(dangling, ".keep"), "");
		await symlink(join(root, "missing.png"), join(dangling, "render.png"));
		await expect(createFrameOutput(reference, dangling)).rejects.toThrow("output already exists");

		const concurrent = await createFrameOutput(reference, join(root, "concurrent"));
		await concurrent.write("render.png", "ours");
		await rename(join(root, "concurrent", "render.png"), join(root, "original-render.png"));
		await writeFile(join(root, "concurrent", "render.png"), "competitor");
		await concurrent.rollback();
		expect(await Bun.file(join(root, "concurrent", "render.png")).text()).toBe("competitor");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
