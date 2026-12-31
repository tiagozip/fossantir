export const createSlideAutosave = <T extends { id: string }>(write: (value: T) => Promise<void>, delay = 600) => {
	const timers = new Map<string, ReturnType<typeof setTimeout>>();
	const writes = new Map<string, { value: T; done: Promise<void> }>();
	const persist = (value: T) => {
		const done = (writes.get(value.id)?.done ?? Promise.resolve()).catch(() => undefined).then(() => write(value));
		const next = { value, done };
		writes.set(value.id, next);
		void done.finally(() => { if (writes.get(value.id) === next) writes.delete(value.id); }).catch(() => undefined);
		return done;
	};
	const cancel = (id: string) => {
		clearTimeout(timers.get(id));
		timers.delete(id);
	};
	const flush = (value: T, matchesPending?: (pending: T) => boolean) => {
		cancel(value.id);
		const pending = writes.get(value.id);
		if (pending && matchesPending?.(pending.value)) return pending.done;
		return persist(value);
	};
	const schedule = (value: T) => {
		cancel(value.id);
		timers.set(value.id, setTimeout(() => { cancel(value.id); void persist(value).catch(() => undefined); }, delay));
	};
	const hasPendingWrite = (id: string) => writes.has(id);
	return { schedule, flush, cancel, hasPendingWrite };
};
