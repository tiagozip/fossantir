export const droppedObjectRef = (raw: string, origin: string) => {
	const line = raw.split(/\r?\n/).find((entry) => entry && !entry.startsWith("#"));
	if (!line) return undefined;
	try {
		const url = new URL(line, origin);
		if (url.origin !== origin || url.pathname !== "/workspace/dossier") return undefined;
		const ref = url.searchParams.get("object") ?? "";
		const slash = ref.indexOf("/");
		if (slash < 1 || slash === ref.length - 1 || !/^[A-Za-z0-9_.-]+$/.test(ref.slice(0, slash))) return undefined;
		return { type: ref.slice(0, slash), pk: ref.slice(slash + 1) };
	} catch {
		return undefined;
	}
};
