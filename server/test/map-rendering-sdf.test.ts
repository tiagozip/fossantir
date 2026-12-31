import { expect, test } from "bun:test";
import { decodeRaster, encodePng } from "../lib/raster";
import ai from "../services/ai-fde";
import { activitySymbolRoutes } from "../services/map-rendering-service";

const upload = async (content: string) => {
	const url = new URL("http://localhost/ai-fde/api/symbols/files/manage/upload/temporary");
	const response = await ai.handle({ req: new Request(url, { method: "POST" }), url, path: url.pathname, method: "POST", body: async () => ({ symbolType: "test", usage: { type: "direct", direct: {} }, files: [{ content }] }) });
	if (!response) throw new Error("upload was not handled");
	return (await response.json()).files[0].success.id as string;
};
const get = async (path: string) => {
	const url = new URL(`http://localhost/activity/api${path}`);
	const response = await activitySymbolRoutes.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

test("SDF symbol routes derive inspect metadata and raster channels from uploaded images", async () => {
	const firstId = await upload(Buffer.from(encodePng(Uint8Array.from([255, 0, 0, 255]), 1, 1)).toString("base64"));
	const secondId = await upload(Buffer.from(encodePng(Uint8Array.from([255, 255, 255, 255, 0, 0, 0, 0]), 2, 1)).toString("base64"));
	const inspect = await get(`/symbols/sdf/inspect/${firstId}`);
	expect(await inspect.json()).toEqual({ id: firstId, width: 1, height: 1, radius: 8 });
	const inspectSecond = await get(`/symbols/sdf/inspect/${secondId}`);
	expect((await inspectSecond.json()).width).toBe(2);
	const single = await get(`/symbols/sdf/single/${secondId}`);
	expect(single.headers.get("content-type")).toBe("image/png");
	const singleBytes = Buffer.from(await single.arrayBuffer());
	const alpha = decodeRaster(singleBytes)?.rgba;
	expect(alpha?.[3]).toBeGreaterThan(128);
	expect(alpha?.[7]).toBeLessThan(128);
	const multi = await get(`/symbols/sdf/multi/${secondId}`);
	expect(multi.headers.get("content-type")).toBe("image/png");
	const rgb = decodeRaster(Buffer.from(await multi.arrayBuffer()))?.rgba;
	expect(rgb?.[3]).toBe(255);
	expect(rgb?.[4]).toBeLessThan(128);
	expect(rgb?.[4]).toBeLessThan(rgb?.[5] ?? 0);
	expect((await get("/symbols/sdf/inspect/missing")).status).toBe(404);
});
