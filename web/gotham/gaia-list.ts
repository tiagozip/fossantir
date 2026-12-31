export const createMapListLoader = <T>(read: () => Promise<T[]>, callbacks: { loaded: (items: T[]) => void; failed: () => void; pending: (value: boolean) => void }) => {
	let generation = 0;
	return {
		invalidate: () => { generation++; },
		load: async () => {
			const token = ++generation;
			callbacks.pending(true);
			try {
				const items = await read();
				if (token === generation) callbacks.loaded(items);
			} catch {
				if (token === generation) callbacks.failed();
			} finally {
				if (token === generation) callbacks.pending(false);
			}
		},
	};
};
