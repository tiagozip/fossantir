import type { Obj, ObjectType } from "./api";
import type { Ref } from "./ui";
import { objectKey } from "./gaia-dropped";
import { objectGeometryOverlays } from "./gaia-object-geometry";

export const sameMapObject = (selected: Obj | undefined, object: Obj) => selected?.__apiName === object.__apiName && selected.__primaryKey === object.__primaryKey;

export const railAfterObjectPick = <T>(object: Obj | undefined, current: T): T | "selection" => object ? "selection" : current;

export const visibleLayerMembers = <L extends { type: { apiName: string }; visible: boolean; objects: Obj[] }>(
	treeLayers: readonly L[],
	byType: ReadonlyMap<string, L>,
	lockedLayers: ReadonlySet<string> = new Set(),
) => {
	const items = new Map<string, { o: Obj; l: L; key: string }>();
	for (const layer of treeLayers) {
		if (!layer.visible) continue;
		for (const o of layer.objects) {
			const id = objectKey(o);
			const existing = items.get(id);
			if (!existing || (lockedLayers.has(existing.key) && !lockedLayers.has(layer.type.apiName))) {
				items.set(id, { o, l: byType.get(o.__apiName) ?? layer, key: layer.type.apiName });
			}
		}
	}
	return [...items.values()];
};

export const unlockedMapLayerKeys = (
	visibleObjects: readonly { o: Obj; key: string }[],
	lockedLayers: ReadonlySet<string>,
) => new Map(visibleObjects.flatMap(({ o, key }) => lockedLayers.has(key) ? [] : [[objectKey(o), key] as const]));

export const mapWorkspaceObjects = async (refs: Ref[], load: (type: string, pk: string) => Promise<Obj>, types: readonly ObjectType[] = []): Promise<Obj[]> => {
	const results: (Obj | undefined)[] = new Array(refs.length);
	let next = 0;
	const worker = async () => {
		while (next < refs.length) {
			const index = next++;
			const ref = refs[index];
			if (ref) results[index] = await load(ref.type, ref.pk).catch(() => undefined);
		}
	};
	await Promise.all(Array.from({ length: Math.min(8, refs.length) }, worker));
	return results.filter((obj): obj is Obj => !!obj && objectGeometryOverlays([obj], types).length > 0);
};

export const MAX_DROPPED_OBJECTS = 5000;

export const droppedObjectRefs = (raw: string, origin: string, read: (line: string, origin: string) => Ref | undefined): Ref[] => {
	const seen = new Set<string>();
	const refs: Ref[] = [];
	for (const line of raw.split(/\r?\n/)) {
		if (!line || line.startsWith("#")) continue;
		const ref = read(line, origin);
		if (!ref) continue;
		const key = `${ref.type}/${ref.pk}`;
		if (seen.has(key)) continue;
		seen.add(key);
		refs.push(ref);
		if (refs.length === MAX_DROPPED_OBJECTS) break;
	}
	return refs;
};
