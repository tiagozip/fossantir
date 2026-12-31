export type MergeResult = {
	value: Record<string, unknown>;
	conflicts: string[];
};

const canonical = (value: unknown): string => {
	if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
	if (value && typeof value === "object")
		return `{${Object.keys(value)
			.sort()
			.filter((key) => (value as Record<string, unknown>)[key] !== undefined)
			.map(
				(key) =>
					`${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`,
			)
			.join(",")}}`;
	return JSON.stringify(value) ?? "undefined";
};

const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);

const isObject = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const keyOf = (item: unknown) => {
	if (!isObject(item)) return undefined;
	const definition = item.definition;
	if (isObject(definition) && typeof definition.id === "string" && definition.id)
		return `definition:${definition.id}`;
	for (const field of ["id", "rid", "datasetRid"]) {
		const value = item[field];
		if (typeof value === "string" && value) return `${field}:${value}`;
	}
	return undefined;
};

const keyedItems = (value: unknown) => {
	if (value === undefined) return new Map<string, unknown>();
	if (!Array.isArray(value)) return undefined;
	const items = new Map<string, unknown>();
	for (const item of value) {
		const key = keyOf(item);
		if (key === undefined || items.has(key)) return undefined;
		items.set(key, item);
	}
	return items;
};

const mergeValue = (
	base: unknown,
	ours: unknown,
	theirs: unknown,
	path: string,
	conflicts: string[],
): unknown => {
	if (same(ours, theirs)) return ours;
	if (same(base, ours)) return theirs;
	if (same(base, theirs)) return ours;
	if (isObject(ours) && isObject(theirs)) {
		const baseObject = isObject(base) ? base : {};
		const out: Record<string, unknown> = {};
		const keys = new Set([...Object.keys(ours), ...Object.keys(theirs)]);
		for (const key of keys) {
			const merged = mergeValue(
				baseObject[key],
				ours[key],
				theirs[key],
				`${path}.${key}`,
				conflicts,
			);
			if (merged !== undefined) out[key] = merged;
		}
		return out;
	}
	const baseItems = keyedItems(base);
	const ourItems = keyedItems(ours);
	const theirItems = keyedItems(theirs);
	if (
		baseItems &&
		ourItems &&
		theirItems &&
		(Array.isArray(ours) || Array.isArray(theirs))
	) {
		const out: unknown[] = [];
		const keys = [...new Set([...ourItems.keys(), ...theirItems.keys()])];
		for (const key of keys) {
			const merged = mergeValue(
				baseItems.get(key),
				ourItems.get(key),
				theirItems.get(key),
				`${path}[${key}]`,
				conflicts,
			);
			if (merged !== undefined) out.push(merged);
		}
		return out;
	}
	conflicts.push(path);
	return ours;
};

export const mergeContent = (
	base: Record<string, unknown>,
	ours: Record<string, unknown>,
	theirs: Record<string, unknown>,
): MergeResult => {
	const conflicts: string[] = [];
	const strip = (content: Record<string, unknown>) => {
		const { version: _version, ...rest } = content;
		return rest;
	};
	const value = mergeValue(
		strip(base),
		strip(ours),
		strip(theirs),
		"",
		conflicts,
	) as Record<string, unknown>;
	return { value, conflicts };
};
