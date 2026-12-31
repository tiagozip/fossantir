import { expect, test } from "bun:test";
import { fitFollowCamera, wrappedLongitude } from "../../web/gotham/gaia-follow-camera";

import { followSelectedObject } from "../../web/gotham/gaia-selection";

test("resolve the shared pick by ontology identity, not the containing layer", () => {
	const wanted = { __apiName: "places", __primaryKey: "1" };
	const layers = [{ name: "places", objects: [] }, { name: "$dropped", objects: [{ __apiName: "routes", __primaryKey: "1" }, wanted] }];
	expect(followSelectedObject(layers, "places", "1")).toBe(wanted);
	expect(followSelectedObject(layers, "$dropped", "1")).toBeUndefined();
});

const camera = {lon: -179, lat: 38, zoom: 8, width: 800, height: 600, pitch: 30, bearing: -45};

test("fit the whole leader viewport without changing center or orientation", () => {
	expect(fitFollowCamera(camera, 800, 600)).toEqual({center: [-179, 38], zoom: 7, pitch: 30, bearing: -45});
	expect(fitFollowCamera(camera, 400, 900).zoom).toBe(6);
	expect(fitFollowCamera(camera, 1200, 300).zoom).toBe(6);
	expect(fitFollowCamera({...camera, zoom: 0}, 10, 10).zoom).toBe(-2);
});

test("wrap cursor longitudes from either side of the antimeridian", () => {
	expect([181, -181, -900, 179.5].map(wrappedLongitude)).toEqual([-179, 179, -180, 179.5]);
});
