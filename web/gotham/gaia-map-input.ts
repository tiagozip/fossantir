import { useEffect, useState } from "react";
import { readOnly } from "./public-mode";
import type { Ref } from "./ui";

const key = "gotham.workspace";

type Input = { source: "drop" | "link"; refs: Ref[] } | { source: "workspace"; refs: Ref[]; payload: string };

const workspaceInput = (payload: string | null): Input | undefined => {
	if (readOnly || !payload) return;
	try {
		const entries: unknown = JSON.parse(payload);
		if (!Array.isArray(entries)) return;
		const refs = entries.filter((entry): entry is Ref => typeof entry?.type === "string" && typeof entry?.pk === "string");
		if (refs.length) return { source: "workspace", refs, payload };
	} catch {
		return;
	}
};

const routeInput = (): Input | undefined => {
	const object = new URLSearchParams(location.search).get("object");
	const slash = object?.indexOf("/") ?? -1;
	if (object && slash > 0 && slash < object.length - 1) return { source: "link", refs: [{ type: object.slice(0, slash), pk: object.slice(slash + 1) }] };
	return readOnly ? undefined : workspaceInput(localStorage.getItem(key));
};

export const consumeMapInput = (input: Input) => {
	if (input.source === "workspace" && localStorage.getItem(key) === input.payload) localStorage.removeItem(key);
};

export const useMapInput = () => {
	const [input, setInput] = useState(routeInput);
	useEffect(() => {
		const route = () => setInput(routeInput());
		const receive = (event: StorageEvent) => {
			if (event.storageArea !== localStorage || event.key !== key) return;
			const incoming = workspaceInput(event.newValue);
			if (incoming) setInput(incoming);
		};
		addEventListener("popstate", route);
		addEventListener("storage", receive);
		return () => {
			removeEventListener("popstate", route);
			removeEventListener("storage", receive);
		};
	}, []);
	return { input, drop: (refs: Ref[]) => setInput({ source: "drop", refs }) };
};
