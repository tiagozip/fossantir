export const bare = <T>(source?: Record<string, T> | null): Record<string, T> =>
	Object.assign(Object.create(null) as Record<string, T>, source ?? {});
