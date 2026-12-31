import { type Obj, type ObjectType, objectTypes, searchObjects } from "./api";

export const queryBrowserObjects = async (query: string) => {
	const types = await objectTypes();
	const results = await Promise.allSettled(
		types.map(async (type) => {
			const { data } = await searchObjects(type.apiName, query, 12);
			return data.map((obj) => ({ obj, type }));
		}),
	);
	if (results.length && results.every((result) => result.status === "rejected")) throw new Error("Could not search objects. Try again.");
	return {
		hits: results.flatMap((result): { obj: Obj; type: ObjectType }[] => (result.status === "fulfilled" ? result.value : [])),
		partial: results.some((result) => result.status === "rejected"),
	};
};
