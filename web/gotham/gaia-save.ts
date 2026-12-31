export const createMapSaveGate = () => {
	let generation = 0;
	let pending = false;
	return {
		start: () => {
			if (pending) return;
			pending = true;
			return ++generation;
		},
		current: (token: number) => token === generation,
		finish: (token: number) => { if (token === generation) pending = false; },
		reset: () => { generation++; pending = false; },
	};
};
