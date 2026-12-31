import { type Obj, type ObjectType, objectTypes, propertiesOf } from "./api";
import { explorerLoaders } from "./explorer-loaders";
import { matchesExplorerSyntax, parseExplorerSyntax } from "./explorer-search-syntax";

export const searchExplorerHome = async (query: string, signal?: AbortSignal, scopedTypes?: ObjectType[]): Promise<{ obj: Obj; type: ObjectType }[]> => {
	const types = scopedTypes ?? (await objectTypes());
	signal?.throwIfAborted();
	const parsed = parseExplorerSyntax(query);
	const hits = await Promise.all(types.map(async (type) => {
		const objects = await explorerLoaders.objects(type.apiName, signal);
		return objects
			.filter((obj) => parsed.empty || matchesExplorerSyntax(propertiesOf(obj).map(([, value]) => String(value)), parsed))
			.map((obj) => ({ obj, type }));
	}));
	return hits.flat();
};
