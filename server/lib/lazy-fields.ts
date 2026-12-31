type Thunks = Record<string, () => unknown>;

const lazyKeys = new WeakMap<object, Set<string>>();

export const lazyFields = <T extends object, L extends Thunks>(
	target: T,
	thunks: L,
) => {
	const pending = lazyKeys.get(target) ?? new Set<string>();
	lazyKeys.set(target, pending);
	for (const [key, compute] of Object.entries(thunks)) {
		const settle = (value: unknown) => {
			pending.delete(key);
			Object.defineProperty(target, key, {
				value,
				configurable: true,
				enumerable: true,
				writable: true,
			});
			return value;
		};
		pending.add(key);
		Object.defineProperty(target, key, {
			get: () => settle(compute()),
			set: settle,
			configurable: true,
			enumerable: true,
		});
	}
	return target as T & { [K in keyof L]: ReturnType<L[K]> };
};

export const assignSettled = (
	target: Record<string, unknown>,
	source: Record<string, unknown>,
) => {
	const pending = lazyKeys.get(source);
	if (!pending?.size) return Object.assign(target, source);
	for (const key of Object.keys(source))
		if (!pending.has(key)) target[key] = source[key];
	return target;
};
