import { useRef, useState } from "react";
import { type Saved, saved } from "./api";

export const useWorkbenchSave = (activeId?: string, focusAfterSave?: () => void) => {
	const [failures, setFailures] = useState<Record<string, Record<string, unknown>>>({});
	const active = useRef(activeId);
	active.current = activeId;
	const attempts = useRef(new Map<string, symbol>());
	const pending = useRef(new Set<string>());
	const latest = useRef(new Map<string, Record<string, unknown>>());
	const queues = useRef(new Map<string, Promise<void>>());
	const committed = useRef(new Map<string, Saved>());
	const remember = (id: string, data: Record<string, unknown>) => latest.current.set(id, data);
	const persist = async (id: string, data: Record<string, unknown>): Promise<boolean> => {
		const attempt = Symbol();
		attempts.current.set(id, attempt);
		pending.current.add(id);
		const previous = queues.current.get(id) ?? Promise.resolve();
		const write = previous.then(() => saved.update("boards", id, data)).then((item) => {
			const known = committed.current.get(id);
			if (!known || String(item.updatedAt ?? "") >= String(known.updatedAt ?? "")) committed.current.set(id, item);
		});
		const settled = write.catch(() => undefined);
		queues.current.set(id, settled);
		try {
			await write;
			if (attempts.current.get(id) !== attempt) return true;
			if (latest.current.get(id) === data) latest.current.delete(id);
			if (active.current === id && document.activeElement?.closest(".gx-wb-save-error")) focusAfterSave?.();
			setFailures((current) => {
				const next = { ...current };
				delete next[id];
				return next;
			});
			return true;
		} catch {
			if (attempts.current.get(id) === attempt) setFailures((current) => ({ ...current, [id]: data }));
			return false;
		} finally {
			if (queues.current.get(id) === settled) queues.current.delete(id);
			if (attempts.current.get(id) === attempt) pending.current.delete(id);
		}
	};
	const retry = () => {
		if (!activeId || pending.current.has(activeId)) return;
		const data = latest.current.get(activeId) ?? failures[activeId];
		if (data) void persist(activeId, data);
	};
	const source = (item: Saved): Record<string, unknown> => {
		const draft = latest.current.get(item.id);
		if (draft) return draft;
		const known = committed.current.get(item.id);
		if (known?.updatedAt && item.updatedAt && String(item.updatedAt) < String(known.updatedAt)) return known;
		return item;
	};
	return { persist, retry, remember, source, draft: (id: string) => latest.current.get(id), failed: !!activeId && !!failures[activeId] };
};
