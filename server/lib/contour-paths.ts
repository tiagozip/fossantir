import { me, now } from "./store";

export type NodeId = { id: string };

export type Node = {
	id: string;
	parent: string | null;
	boardType: string;
	boardState: Record<string, any>;
	boardViewState: Record<string, any> | null;
	parameters: unknown;
	changeId: string;
	shouldCheckpoint: boolean;
};

export type Ref = {
	id: { rid: string };
	name: string;
	head: NodeId;
	version: { version: number };
	tagId: string | null;
	description: string | null;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	nodes: Node[];
	redo: Node[];
};

const refs = new Map<string, Ref>();

export const newId = () => crypto.randomUUID();

export const refView = ({ nodes, redo, ...ref }: Ref) => ({
	...ref,
	graphId: { id: ref.id.rid },
});

export const getRef = (rid: string) => refs.get(rid);

export const cloneRef = (ref: Ref) => {
	const copy = structuredClone(ref);
	copy.id = { rid: `ri.contour.main.ref.${newId()}` };
	copy.createdBy = me.id;
	copy.createdAt = now();
	copy.updatedAt = copy.createdAt;
	refs.set(copy.id.rid, copy);
	return copy;
};

const renameStrings = (value: unknown, renamed: Map<string, string>): unknown => {
	if (typeof value === "string") return renamed.get(value) ?? value;
	if (Array.isArray(value)) return value.map((entry) => renameStrings(entry, renamed));
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, renameStrings(entry, renamed)]));
};

export const cloneRefs = (sources: Ref[]) => {
	const copies = sources.map(cloneRef);
	const renamed = new Map(sources.map((source, index) => [source.id.rid, copies[index].id.rid]));
	for (const copy of copies) {
		copy.nodes = renameStrings(copy.nodes, renamed) as Ref["nodes"];
		copy.redo = renameStrings(copy.redo, renamed) as Ref["redo"];
	}
	return copies;
};

const mentions = (value: unknown, text: string): boolean => {
	if (value === text) return true;
	if (!value || typeof value !== "object") return false;
	return Object.values(value).some((entry) => mentions(entry, text));
};

export const dependenciesOf = (ref: Ref, candidates: Ref[]) => {
	const found = new Set<Ref>();
	const pending = [ref];
	for (const current of pending)
		for (const candidate of candidates) {
			if (candidate.id.rid === ref.id.rid || found.has(candidate)) continue;
			if (!mentions(current.nodes, candidate.id.rid)) continue;
			found.add(candidate);
			pending.push(candidate);
		}
	return candidates.filter((candidate) => found.has(candidate));
};

export const exportRefs = () => [...refs.values()];

export const restoreRefs = (saved: Ref[]) => {
	for (const ref of saved) refs.set(ref.id.rid, ref);
};

export const createRef = (
	name: string,
	root: Omit<Node, "id" | "parent" | "changeId">,
) => {
	const node: Node = { ...root, id: newId(), parent: null, changeId: newId() };
	const stamp = now();
	const ref: Ref = {
		id: { rid: `ri.contour.main.ref.${newId()}` },
		name,
		head: { id: node.id },
		version: { version: 1 },
		tagId: null,
		description: null,
		createdBy: me.id,
		createdAt: stamp,
		updatedAt: stamp,
		nodes: [node],
		redo: [],
	};
	refs.set(ref.id.rid, ref);
	return ref;
};

export const chainTo = (ref: Ref, nodeId: string) => {
	const byId = new Map(ref.nodes.map((n) => [n.id, n]));
	const chain: Node[] = [];
	let cursor = byId.get(nodeId);
	while (cursor) {
		chain.unshift(cursor);
		cursor = cursor.parent ? byId.get(cursor.parent) : undefined;
	}
	return chain;
};

export const bump = (ref: Ref) => {
	ref.version = { version: ref.version.version + 1 };
	ref.updatedAt = now();
	return ref;
};

export const undoRedoStatus = (ref: Ref) => ({
	canUndo: ref.nodes.length > 1,
	canRedo: ref.redo.length > 0,
});

export const insertNode = (
	ref: Ref,
	parentId: string,
	boardType: string,
	boardState: Record<string, any>,
	parameters: unknown,
) => {
	const node: Node = {
		id: newId(),
		parent: parentId,
		boardType,
		boardState,
		boardViewState: null,
		parameters,
		changeId: newId(),
		shouldCheckpoint: false,
	};
	const children = ref.nodes.filter((n) => n.parent === parentId);
	ref.nodes.push(node);
	for (const child of children) child.parent = node.id;
	if (ref.head.id === parentId) ref.head = { id: node.id };
	bump(ref);
	ref.redo = [];
	return node;
};

export const removeNode = (ref: Ref, nodeId: string) => {
	const node = ref.nodes.find((n) => n.id === nodeId);
	if (!node || node.parent === null) return;
	for (const child of ref.nodes.filter((n) => n.parent === nodeId))
		child.parent = node.parent;
	ref.nodes = ref.nodes.filter((n) => n.id !== nodeId);
	if (ref.head.id === nodeId) ref.head = { id: node.parent };
	bump(ref);
};

export const snapshot = (node: Node) => ({
	id: node.id,
	boardType: node.boardType,
	boardState: node.boardState,
	boardViewState: node.boardViewState,
	changeId: node.changeId,
	shouldCheckpoint: node.shouldCheckpoint,
});

export const nodeMetadata = (node: Node) => ({
	id: { id: node.id },
	parent: node.parent ? { id: node.parent } : null,
	boardType: node.boardType,
	changeId: { id: node.changeId },
});
