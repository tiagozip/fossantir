import { AsyncLocalStorage } from "node:async_hooks";

export type ObjectEdit = {
	kind: "create" | "modify" | "delete";
	typeId: string;
	typeRid: string;
	primaryKey: string;
	primaryKeyField: string;
	objectRid: string;
	before: Record<string, string> | null;
	after: Record<string, string> | null;
	origin?: string[];
	actionRid?: string;
};

const originStore = new AsyncLocalStorage<string[]>();

export const withEditOrigin = <T>(origin: string, work: () => T) =>
	originStore.run([...(originStore.getStore() ?? []), origin], work);

type Listener = (edit: ObjectEdit) => Promise<void> | void;

const listeners = new Set<Listener>();

export const onObjectEdit = (listener: Listener) => {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
};

const queuedListeners = new Set<(edit: ObjectEdit) => void>();

export const onObjectEditQueued = (listener: (edit: ObjectEdit) => void) => {
	queuedListeners.add(listener);
};

let queue: Promise<unknown> = Promise.resolve();

export const emitObjectEdit = (input: ObjectEdit) => {
	const origin = originStore.getStore();
	const edit = origin ? { ...input, origin: [...origin] } : input;
	for (const listener of queuedListeners) listener(edit);
	queue = queue.then(() =>
		Promise.allSettled(
			[...listeners].map(async (listener) => {
				await listener(edit);
			}),
		),
	);
	return queue;
};

export const flushObjectEdits = async () => {
	await queue;
};

export const changedProperties = (edit: ObjectEdit) => {
	const names = new Set([
		...Object.keys(edit.before ?? {}),
		...Object.keys(edit.after ?? {}),
	]);
	return [...names].filter(
		(name) => (edit.before?.[name] ?? "") !== (edit.after?.[name] ?? ""),
	);
};
