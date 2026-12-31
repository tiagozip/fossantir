export const objectRefFromDrop = (raw: string, origin: string) => {
	const line = raw.split(/\r?\n/).find((entry) => entry && !entry.startsWith("#"));
	if (!line) return;
	try {
		const url = new URL(line, origin);
		if (url.origin !== origin || url.username || url.password || !["/workspace/dossier", "/workspace/browser"].includes(url.pathname)) return;
		const ref = url.searchParams.get("object");
		if (!ref || !/^[A-Za-z0-9_.-]+\/.+$/.test(ref)) return;
		const slash = ref.indexOf("/");
		const type = ref.slice(0, slash);
		const pk = ref.slice(slash + 1);
		if (type === "." || type === ".." || pk === "." || pk === "..") return;
		return { type, pk };
	} catch {
		return;
	}
};
