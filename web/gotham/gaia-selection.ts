import type { Obj } from "./api";
import type { LivePick } from "./live";

export const followSelectedObject = (layers: readonly {objects: Obj[]}[], type: string, key: string) => {
	for (const layer of layers) {
		const object = layer.objects.find(obj => obj.__apiName === type && String(obj.__primaryKey) === key);
		if (object) return object;
	}
};

export const liveSelection = (pick: LivePick): Obj => ({
	...pick.props,
	lat: pick.lat,
	lon: pick.lon,
	__apiName: "live-source",
	__primaryKey: pick.id,
	__title: pick.name,
	__liveSourceId: pick.sourceId,
	__liveSourceName: pick.source,
});
