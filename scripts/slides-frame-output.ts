import { closeSync, fstatSync, lstatSync, mkdirSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export const frameOutputs = () => {
	const created: { path: string; dev: number; ino: number }[] = [];
	return {
		write(path: string, bytes: Uint8Array) {
			const target = resolve(path);
			mkdirSync(dirname(target), { recursive: true });
			const fd = openSync(target, "wx");
			try {
				const { dev, ino } = fstatSync(fd);
				created.push({ path: target, dev, ino });
				writeFileSync(fd, bytes);
			} finally {
				closeSync(fd);
			}
		},
		rollback() {
			for (const file of created) {
				const current = lstatSync(file.path, { throwIfNoEntry: false });
				if (current?.dev === file.dev && current.ino === file.ino) unlinkSync(file.path);
			}
			created.length = 0;
		},
	};
};
