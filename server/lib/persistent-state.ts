import { kvGet, kvSet } from "../db";

const serialize = (namespace: string, key: string, read: () => unknown) => {
	let queue: Promise<unknown> = Promise.resolve();
	return () => {
		queue = queue
			.then(() => kvSet(namespace, key, read()))
			.catch((error) =>
				console.error(`[state] ${namespace}/${key} write failed`, error),
			);
		return queue;
	};
};

type JsonMap<K extends string, V> = {
	entries?: Array<[K, V]>;
	values?: Record<K, V>;
};

const toEntries = <K extends string, V>(
	value: JsonMap<K, V> | Array<[K, V]> | undefined,
) => {
	if (Array.isArray(value)) return value;
	if (value?.entries) return value.entries;
	if (value?.values) return Object.entries(value.values) as Array<[K, V]>;
	return [];
};

export const persistentMap = async <K extends string, V>(
	namespace: string,
	key: string,
) => {
	const stored = await kvGet<JsonMap<K, V> | Array<[K, V]>>(
		namespace,
		key,
	);
	const map = new Map<K, V>(toEntries(stored));
	const save = serialize(namespace, key, () => ({
		entries: [...map.entries()],
	}));
	return { map, save };
};

export const persistentArray = async <T>(namespace: string, key: string) => {
	const stored = await kvGet<T[]>(namespace, key);
	const values = Array.isArray(stored) ? stored : [];
	const save = serialize(namespace, key, () => [...values]);
	return { values, save };
};
