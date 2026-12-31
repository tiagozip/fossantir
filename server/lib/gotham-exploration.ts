import { maxExplorationSteps, maxListKeyLength, maxListObjects } from "../../web/gotham/explorer-list";
import { decodePath } from "../../web/gotham/explorer-path";

type Entry = Record<string, unknown>;

const apiName = /^[A-Za-z0-9_.-]{1,128}$/;

export const cleanExploration = (input: Entry, existing?: Entry): Entry => {
	const out: Entry = { ...input };
	if ("objectType" in input || !existing) {
		const type = typeof input.objectType === "string" && apiName.test(input.objectType) ? input.objectType : undefined;
		if (!type) out.objectType = existing?.objectType;
		else out.objectType = type;
	}
	if ("path" in input || !existing) out.path = decodePath(JSON.stringify(Array.isArray(input.path) ? input.path : [])).slice(0, maxExplorationSteps);
	if ("mode" in input) out.mode = input.mode === "list" ? "list" : "exploration";
	if ("objects" in input) {
		const refs = Array.isArray(input.objects) ? (input.objects as unknown[]).filter((o): o is string => typeof o === "string" && o.length <= maxListKeyLength) : [];
		out.objects = [...new Set(refs)].slice(0, maxListObjects);
	}
	return out;
};
