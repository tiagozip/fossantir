import type { ObjectType } from "./api";

export const findMapSourceTypes = (types: ObjectType[], term: string) => {
	const needle = term.trim().toLocaleLowerCase();
	if (!needle) return types;
	return types.filter((type) => type.displayName.toLocaleLowerCase().includes(needle) || type.apiName.toLocaleLowerCase().includes(needle));
};
