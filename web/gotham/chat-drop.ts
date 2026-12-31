import { fileKinds } from "../../server/lib/gotham-kinds";
import { gothamPaths } from "./paths";

export const sharedChatLink = (value: string, origin: string) => {
	const candidate = value.split(/\r?\n/).find((line) => line.trim() && !line.startsWith("#"))?.trim();
	if (!candidate) return undefined;
	try {
		const url = new URL(candidate, origin);
		if (url.origin !== origin || url.username || url.password) return undefined;
		const object = url.searchParams.get("object");
		if (url.pathname === "/workspace/dossier" && object && /^[^/]+\/.+/.test(object)) return url.href;
		const artifact = Object.values(fileKinds).some(({ app, param }) => url.pathname === `/workspace/${gothamPaths[app]}` && Boolean(url.searchParams.get(param)));
		return artifact ? url.href : undefined;
	} catch {
		return undefined;
	}
};
