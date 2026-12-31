import type { Obj, ObjectType } from "./api";
import { matchesMapQuery, type MapQuery } from "./gaia-query";

export const mapQueryResults = (objects: Obj[], query: MapQuery, now = Date.now(), types: readonly ObjectType[] = []) =>
	objects.filter((object) => matchesMapQuery(object, query, now, types));

export const selectMapResults = (results: Obj[], chosen: ReadonlySet<string>) =>
	results.filter((object) => chosen.has(String(object.__primaryKey)));

export const committedMapResultKeys = (results: Obj[], chosen: ReadonlySet<string>, sourceKeys?: string[]) => {
	const picked = selectMapResults(results, chosen).map((object) => String(object.__primaryKey));
	return sourceKeys || picked.length < results.length ? picked : undefined;
};
