import { expect, test } from "bun:test";
import { storePoint } from "../../web/gotham/logx-point";

const store = (lat: unknown, lon: unknown) => ({ __apiName: "stores", __primaryKey: "1", lat, lon });

test("LogX accepts finite world coordinates only", () => {
	expect(storePoint(store(47, 5))).toEqual([5, 47]);
	expect(storePoint(store("47", "5"))).toEqual([5, 47]);
	expect(storePoint(store(91, 5))).toBeUndefined();
	expect(storePoint(store(47, 181))).toBeUndefined();
	expect(storePoint(store("Infinity", 5))).toBeUndefined();
	expect(storePoint(store(undefined, undefined))).toBeUndefined();
	expect(storePoint(store(47, null))).toBeUndefined();
	expect(storePoint(store("", 5))).toBeUndefined();
});
