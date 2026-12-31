import { lstat, mkdir, open, unlink } from "node:fs/promises";
import { resolve } from "node:path";

export const writeShellDetailOutputs = async (referencePath: string, localPath: string, output: string, region: string, buffers: [Buffer, Buffer, Buffer], afterCreate?: (index: number) => Promise<void>) => {
	if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(region)) throw new Error("Output region must be a safe filename");
	const files = [`${region}-reference.png`, `${region}-local.png`, `${region}-diff.png`].map((name) => resolve(output, name));
	const inputs = new Set([resolve(referencePath), resolve(localPath)]);
	if (files.some((path) => inputs.has(path))) throw new Error("Output files must not overwrite reference or local inputs");
	await mkdir(output, { recursive: true });
	const created: { path: string; dev: number; ino: number }[] = [];
	try {
		for (const [index, path] of files.entries()) {
			const handle = await open(path, "wx");
			try {
				const { dev, ino } = await handle.stat();
				created.push({ path, dev, ino });
				await handle.writeFile(buffers[index]);
			} finally {
				await handle.close();
			}
			await afterCreate?.(index);
		}
		return files;
	} catch (error) {
		for (const entry of created) {
			try {
				const current = await lstat(entry.path);
				if (current.dev === entry.dev && current.ino === entry.ino) await unlink(entry.path);
			} catch {}
		}
		throw error;
	}
};
