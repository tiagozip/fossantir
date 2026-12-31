export const startMapQueryRefresh = (
	refresh: () => Promise<void>,
	schedule: (tick: () => void, milliseconds: number) => () => void = (tick, milliseconds) => {
		const timer = setInterval(tick, milliseconds);
		return () => clearInterval(timer);
	},
) => {
	let active = true;
	let pending = false;
	const stop = schedule(() => {
		if (!active || pending) return;
		pending = true;
		Promise.resolve().then(refresh).catch(() => undefined).finally(() => { pending = false; });
	}, 30_000);
	return () => { active = false; stop(); };
};
