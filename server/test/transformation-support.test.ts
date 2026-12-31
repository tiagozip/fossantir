import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (input: unknown) => {
	const url = new URL("http://localhost/mio/api/transformation/can-transformation-run");
	const request = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
	const response = await dispatch(request, url, url.pathname);
	if (!response) throw new Error("unhandled transformation support request");
	return response;
};

test("transformation support inspects transformation payload and local ffmpeg capabilities", async () => {
	const imageResponse = await call({ type: "image", image: { operations: [] } });
	expect(imageResponse.status).toBe(200);
	expect(await imageResponse.json()).toBe(true);
	expect(await (await call({ type: "audioToText", audioToText: { operation: { type: "waveform", waveform: {} } } })).json()).toBe(true);
	expect(await (await call({ type: "audioToText", audioToText: { operation: { type: "transcribe", transcribe: {} } } })).json()).toBe(false);
	expect(await (await call({ type: "videoToImage", videoToImage: {} })).json()).toBe(true);
	expect(await (await call({ type: "unknown" })).json()).toBe(false);
	expect((await call(null)).status).toBe(400);
	expect((await call({})).status).toBe(400);
});
