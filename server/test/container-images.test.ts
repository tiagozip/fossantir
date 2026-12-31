import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";
const call = async (path: string, method = "GET", data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${path}`);
	return response;
};

beforeAll(async () => { await loadServices(); });

test("image catalog follows workspace images and paginates their real license metadata", async () => {
	const id = crypto.randomUUID();
	const imageRid = `ri.foundry-container-service.main.image.${id}`;
	const first = { name: "First", rid: `ri.foundry-container-service.main.license.first-${id}` };
	const second = { name: "Second", rid: `ri.foundry-container-service.main.license.second-${id}` };
	const before = await call("/foundry-container-service/api/images");
	expect(before.status).toBe(200);
	expect((await before.json()).images.some((image: { rid: string }) => image.rid === imageRid)).toBe(false);
	for (const license of [first, second]) expect((await call("/foundry-container-service/api/containers", "POST", { imageRid, imageType: "JUPYTER", license })).status).toBe(200);
	const list = await call("/foundry-container-service/api/images");
	expect(list.status).toBe(200);
	expect((await list.json()).images.filter((image: { rid: string }) => image.rid === imageRid)).toHaveLength(1);
	const batch = await call("/foundry-container-service/api/images", "POST", { imageRids: [imageRid, "missing"] });
	expect(batch.status).toBe(200);
	expect(await batch.json()).toEqual({ images: [{ rid: imageRid, name: "JUPYTER", imageType: "JUPYTER" }] });
	const empty = await call("/foundry-container-service/api/images", "POST", { imageRids: [imageRid], imageTypes: ["nonexistent"] });
	expect(empty.status).toBe(200);
	expect(await empty.json()).toEqual({ images: [] });
	const licenses = await call(`/foundry-container-service/api/images/${imageRid}/licenses?limit=1`);
	expect(licenses.status).toBe(200);
	const page = await licenses.json();
	expect(page).toEqual({ values: [first], nextPageToken: "1" });
	expect(await (await call(`/foundry-container-service/api/images/${imageRid}/licenses?limit=1&pageToken=${page.nextPageToken}`)).json()).toEqual({ values: [second], nextPageToken: null });
});
