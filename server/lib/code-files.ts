import { json } from "../router";

export const codePathContents = (
	files: Map<string, string>,
	target: string,
) => {
	const contents = target ? files.get(target) : undefined;
	if (contents !== undefined)
		return json({
			metadata: {
				type: "FILE",
				path: target,
				binary: false,
				size: Buffer.byteLength(contents),
			},
			fileContents: Buffer.from(contents).toString("base64"),
			directoryContents: [],
			children: {},
		});
	const descendants = [...files].filter(
		([path]) => !target || path.startsWith(`${target}/`),
	);
	if (target && !descendants.length) return new Response(null, { status: 204 });
	const entries = new Map<string, unknown>();
	const directory = (path: string) =>
		entries.set(path, { type: "DIRECTORY", path, binary: false, size: 0 });
	for (const [path, contents] of descendants) {
		const isMarker = path.endsWith("/");
		const parts = path.replace(/\/$/, "").split("/");
		const depth = isMarker ? parts.length : parts.length - 1;
		for (let index = 1; index <= depth; index++) {
			const parent = parts.slice(0, index).join("/");
			if (!target || parent.startsWith(`${target}/`)) directory(parent);
		}
		if (isMarker) continue;
		entries.set(path, {
			type: "FILE",
			path,
			binary: false,
			size: Buffer.byteLength(contents),
		});
	}
	return json({
		metadata: {
			type: "DIRECTORY",
			path: target || "/",
			binary: false,
			size: 0,
		},
		directoryContents: [...entries.values()],
		children: Object.fromEntries(entries),
	});
};
