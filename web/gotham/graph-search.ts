import { type Obj, type ObjectType, propertiesOf, titleOf } from "./api";
import { matchesGraphQuery, parseGraphQuery } from "./graph-query";

export const graphObjectTypes = async (): Promise<ObjectType[]> => {
	const types: ObjectType[] = [];
	const visited = new Set<string>();
	let token: string | undefined;
	do {
		const params = new URLSearchParams({ pageSize: "500", ...(token ? { pageToken: token } : {}) });
		const response = await fetch(`/api/v2/ontologies/fossantir/objectTypes?${params}`, { credentials: "same-origin" });
		if (!response.ok) throw new Error(`Object metadata unavailable (${response.status})`);
		const page = await response.json() as { data: ObjectType[]; nextPageToken?: string };
		types.push(...page.data);
		token = page.nextPageToken;
		if (token && visited.has(token)) throw new Error("Repeated object type page token");
		if (token) visited.add(token);
	} while (token);
	return types;
};

type ObjectPage = { data: Obj[]; nextPageToken?: string; totalCount?: string };
const graphObjectPage = async (type: string, pageSize = 500, token?: string, signal?: AbortSignal): Promise<ObjectPage> => {
	const params = new URLSearchParams({ pageSize: String(pageSize), ...(token ? { pageToken: token } : {}) });
	const response = await fetch(`/api/v2/ontologies/fossantir/objects/${type}?${params}`, { credentials: "same-origin", signal });
	if (!response.ok) throw new Error(`Object search failed (${response.status})`);
	return response.json();
};

export type GraphSearchResult = { obj: Obj; type: ObjectType };

export const searchGraphObjects = async (
	query: string,
	api: { objectTypes: () => Promise<ObjectType[]>; listObjects: (type: string, pageSize: number, token?: string, signal?: AbortSignal) => Promise<ObjectPage> } = { objectTypes: graphObjectTypes, listObjects: graphObjectPage },
	signal?: AbortSignal,
): Promise<GraphSearchResult[]> => {
	signal?.throwIfAborted();
	const types = await api.objectTypes();
	signal?.throwIfAborted();
	const groups = parseGraphQuery(query);
	const settled = await Promise.allSettled(types.map(async (type) => {
		const matches: GraphSearchResult[] = [];
		const visited = new Set<string>();
		let token: string | undefined;
		do {
			const page = await api.listObjects(type.apiName, 500, token, signal);
			signal?.throwIfAborted();
			matches.push(...page.data.filter((object) => matchesGraphQuery(groups, [titleOf(object, type), ...propertiesOf(object).map(([, value]) => String(value))])).map((object) => ({ obj: object, type })));
			token = page.nextPageToken;
			if (token && visited.has(token)) throw new Error("Repeated object page token");
			if (token) visited.add(token);
		} while (token);
		return matches;
	}));
	signal?.throwIfAborted();
	const available = settled.filter((result): result is PromiseFulfilledResult<GraphSearchResult[]> => result.status === "fulfilled");
	if (types.length && !available.length) throw new Error("Object search unavailable");
	return available.flatMap((result) => result.value);
};
