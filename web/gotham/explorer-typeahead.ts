import type { ObjectType } from "./api";

export type Suggestion =
	| { kind: "search"; key: string; label: string }
	| { kind: "type"; key: string; label: string; type: ObjectType }
	| { kind: "property"; key: string; label: string; type: ObjectType; property: string };

export const suggestionsFor = (query: string, types: ObjectType[], limit = 8): Suggestion[] => {
	const needle = query.trim().toLowerCase();
	if (needle.length < 2) return [];
	const out: Suggestion[] = [{ kind: "search", key: "search", label: query.trim() }];
	for (const type of types) {
		const name = type.pluralDisplayName ?? type.displayName;
		if (`${type.displayName} ${name}`.toLowerCase().includes(needle)) out.push({ kind: "type", key: `type:${type.apiName}`, label: name, type });
	}
	for (const type of types) {
		for (const [property, def] of Object.entries(type.properties)) {
			if (`${property} ${def.displayName ?? ""}`.toLowerCase().includes(needle)) out.push({ kind: "property", key: `property:${type.apiName}:${property}`, label: def.displayName ?? property, type, property });
		}
	}
	return out.slice(0, limit + 1);
};
