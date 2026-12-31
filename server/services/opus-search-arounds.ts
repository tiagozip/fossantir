import { kvGet } from "../db";
import { endpointNotFound } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { resources, scheduleFlush } from "../lib/store";
import { json, type Service } from "../router";

type SearchAround = {
	searchAroundRid: string;
	name: string;
	parentFolderRid: string;
	version: number;
	generation: number;
	searchAround: { startingObjectTypes?: string[]; steps?: { objectTypeRid?: string }[] };
};
const { map: searchArounds, save } = await persistentMap<string, SearchAround>("opus", "search-arounds");

export const SEARCH_AROUND_STORE = "ai-fde-search-around";
export const searchAroundAt = (rid: string) => searchArounds.get(rid);

export const listSearchArounds = () => [...searchArounds.values()];

export default {
	name: "opus-search-arounds",
	prefix: "/opus-server/api/search-around",
	async handle({ path, method, body }) {
		const rest = path.slice("/opus-server/api/search-around".length);
		const v2 = rest === "/v2" || rest.startsWith("/v2/");
		const id = decodeURIComponent((v2 ? rest.slice(3) : rest).replace(/^\//, ""));
		if (!id && method === "POST") {
			const request = (await body()) ?? {};
			if (typeof request.name !== "string" || !request.name.trim() || !request.searchAround)
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
			const rid = `ri.opus.main.search-around.${crypto.randomUUID()}`;
			const saved: SearchAround = { searchAroundRid: rid, name: request.name, parentFolderRid: request.parentFolderRid, version: 1, generation: v2 ? 2 : 1, searchAround: request.searchAround };
			searchArounds.set(rid, saved);
			const time = new Date().toISOString();
			resources.push({ rid, name: saved.name, parent: saved.parentFolderRid, type: "vertex-search-around" as never, createdBy: currentUser().id, createdAt: time, updatedAt: time });
			scheduleFlush();
			await save();
			return json(rid);
		}
		const item = searchArounds.get(id);
		const answersHere = method === "GET" && item?.generation === (v2 ? 2 : 1) && !(await kvGet(SEARCH_AROUND_STORE, id));
		return answersHere ? json(item) : endpointNotFound("SearchAroundService", method, path);
	},
} satisfies Service;
