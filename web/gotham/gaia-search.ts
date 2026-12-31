import type { Obj, ObjectType } from "./api";
import { titleOf } from "./api";

type ResolveType = (object: Obj) => ObjectType;

export const matchesMapSearch = (type: ObjectType, objects: Obj[], query: string, resolveType?: ResolveType) => {
	const needle = query.trim().toLowerCase();
	if (!needle) return true;
	return [type.displayName, type.pluralDisplayName ?? ""].some((name) => name.toLowerCase().includes(needle)) || objects.some((object) => titleOf(object, resolveType?.(object) ?? type).toLowerCase().includes(needle));
};

export const mapSearchObjects = (type: ObjectType, objects: Obj[], query: string, resolveType?: ResolveType) => {
	const needle = query.trim().toLowerCase();
	if (!needle) return objects;
	if ([type.displayName, type.pluralDisplayName ?? ""].some((name) => name.toLowerCase().includes(needle))) return objects;
	return objects.filter((object) => titleOf(object, resolveType?.(object) ?? type).toLowerCase().includes(needle));
};
