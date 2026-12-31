import { linkedObjectPage, linkTypes, listObjects, type Obj } from "./api";
import type { Loaders } from "./explorer-path";

type ObjectPage = { data: Obj[]; nextPageToken?: string | null };

const collectPages = async (read: (cursor?: string) => Promise<ObjectPage>, signal?: AbortSignal) => {
	const objects: Obj[] = [];
	const seen = new Set<string>();
	let cursor: string | undefined;
	for (;;) {
		signal?.throwIfAborted();
		const { data, nextPageToken } = await read(cursor);
		objects.push(...data);
		if (!nextPageToken) return objects;
		if (seen.has(nextPageToken)) throw new Error("Repeated object page token");
		seen.add(nextPageToken);
		cursor = nextPageToken;
	}
};

export const explorerLoaders: Loaders = {
	objects: (type, signal) => collectPages((cursor) => listObjects(type, 1000, cursor, signal), signal),
	links: (type) => linkTypes(type, true),
	linked: (type, pk, link, signal) => collectPages((cursor) => linkedObjectPage(type, pk, link, cursor, signal), signal),
};
