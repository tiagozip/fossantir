import type { Obj } from "./api";

const ONTOLOGY = "/api/v2/ontologies/fossantir";

export const allLinkedObjects = async (type: string, pk: string, link: string, request: (path: string) => Promise<{ data: Obj[]; nextPageToken?: string }> = async (path) => {
	const response = await fetch(path, { credentials: "same-origin" });
	if (!response.ok) throw new Error(`${response.status} ${path}`);
	return response.json();
}) => {
	const objects: Obj[] = [];
	let token: string | undefined;
	const visited = new Set<string>();
	do {
		const page = await request(`${ONTOLOGY}/objects/${type}/${encodeURIComponent(pk)}/links/${link}?pageSize=200${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`);
		objects.push(...page.data);
		token = page.nextPageToken;
		if (token && visited.has(token)) throw new Error("Repeated linked object page token");
		if (token) visited.add(token);
	} while (token);
	return objects;
};
