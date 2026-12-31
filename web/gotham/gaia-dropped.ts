import type { Obj } from "./api";

type Member = { type: string; pk: string };
export type DroppedLayer = { name: string; visible: boolean; members: Member[] };

export const memberKey = (type: string, pk: string): string => JSON.stringify([type, pk]);

export const objectKey = (o: Obj): string => memberKey(o.__apiName, String(o.__primaryKey));

export const restoreDroppedLayer = (value: unknown): DroppedLayer | undefined => {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	const { name, visible, members: rawMembers } = value as Record<string, unknown>;
	if (typeof name !== "string" || !name.trim() || typeof visible !== "boolean" || !Array.isArray(rawMembers)) return;

	const members: Member[] = [];
	const seen = new Set<string>();
	for (const entry of rawMembers) {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
		const { type, pk } = entry as Record<string, unknown>;
		if (typeof type !== "string" || !/^[A-Za-z0-9_.-]+$/.test(type) || type === "." || type === ".." || typeof pk !== "string" || !pk || pk === "." || pk === "..") continue;
		const key = memberKey(type, pk);
		if (seen.has(key)) continue;
		seen.add(key);
		members.push({ type, pk });
	}
	return { name, visible, members };
};

export const addDroppedMembers = (layer: DroppedLayer | undefined, objects: readonly Obj[], date: Date): DroppedLayer | undefined => {
	if (!objects.length) return layer;
	const seen = new Set(layer?.members.map(({ type, pk }) => memberKey(type, pk)));
	const added: Member[] = [];
	for (const object of objects) {
		const key = objectKey(object);
		if (seen.has(key)) continue;
		seen.add(key);
		added.push({ type: object.__apiName, pk: String(object.__primaryKey) });
	}
	if (!added.length) return layer;
	return {
		name: layer?.name ?? `Dropped Object Layer ${date.toLocaleDateString()} ${date.toLocaleTimeString()}`,
		visible: true,
		members: [...(layer?.members ?? []), ...added],
	};
};
