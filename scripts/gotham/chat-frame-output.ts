import { lstat, mkdir, open, realpath, stat, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const outputs = ["render.png", "diff.png", "overlay.png", "side.png", "result.json"];
const present = async (path: string) => lstat(path).then(() => true, () => false);

export const createFrameOutput = async (referencePath: string, outputPath: string) => {
	const reference = resolve(referencePath);
	const directory = resolve(outputPath);
	await mkdir(directory, { recursive: true });
	if (reference === directory || directory.startsWith(`${reference}/`)) throw new Error("output directory cannot be the reference image");
	const referenceInfo = await stat(reference);
	const referenceReal = await realpath(reference);
	for (const name of outputs) {
		const path = resolve(directory, name);
		if (path === reference) throw new Error("output would overwrite the reference image");
		if (await present(path)) {
			const outputInfo = await stat(path).catch(() => undefined);
			if (outputInfo?.dev === referenceInfo.dev && outputInfo.ino === referenceInfo.ino) throw new Error("output aliases the reference image");
			throw new Error(`output already exists: ${name}`);
		}
		if (`${await realpath(dirname(path))}/${name}` === referenceReal) throw new Error("output resolves to the reference image");
	}
	const created: { path: string; dev: number; ino: number }[] = [];
	return {
		directory,
		write: async (name: string, content: Uint8Array | string) => {
			if (!outputs.includes(name)) throw new Error(`unexpected output: ${name}`);
			const path = resolve(directory, name);
			const file = await open(path, "wx");
			const identity = await file.stat();
			created.push({ path, dev: identity.dev, ino: identity.ino });
			try {
				await file.writeFile(content);
			} finally {
				await file.close();
			}
		},
		rollback: async () => {
			for (const file of created.splice(0).reverse()) {
				const identity = await lstat(file.path).catch(() => undefined);
				if (identity?.dev === file.dev && identity.ino === file.ino) await unlink(file.path).catch(() => undefined);
			}
		},
	};
};
