import { kvGet, kvSet } from "../db";

export type WidgetTokenScope = { sandboxRid: string; branchRid: string | null; resourceRids: string[] };

export const saveWidgetTokenScope = (tokenId: string, scope: WidgetTokenScope) => kvSet("widget-token-scopes", tokenId, scope);

export const widgetTokenAllows = async (req: Request, tokenId: string) => {
	if (req.method !== "GET" && req.method !== "HEAD") return false;
	const scope = await kvGet<WidgetTokenScope>("widget-token-scopes", tokenId);
	if (!scope || req.headers.get("sandbox-rid") !== scope.sandboxRid) return false;
	const sandboxes = await kvGet<{ entries: Array<[string, unknown]> }>("widget-registry", "sandboxes");
	if (!sandboxes?.entries.some(([rid]) => rid === scope.sandboxRid)) return false;
	const url = new URL(req.url);
	if (url.search || req.headers.has("upgrade")) return false;
	const paths = scope.resourceRids.map((rid) => rid.includes(".versioned-object-set.")
		? `/object-set-service/api/versionedObjectSets/${rid}/latestVersion`
		: `/object-set-service/api/objectSets/${rid}`);
	return paths.includes(url.pathname);
};
