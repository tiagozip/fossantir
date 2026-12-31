import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { catalog, loadProviders, removeProvider, saveProvider } from "../lib/llm-providers";
import { getLlmUsageSummary } from "../lib/llm-usage";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

await migrate();
const received: { auth: string | null; model: unknown; language: unknown; format: unknown; size: number }[] = [];
const upstream = Bun.serve({
	port: 0,
	async fetch(req) {
		const form = await req.formData();
		const file = form.get("file") as File;
		received.push({ auth: req.headers.get("authorization"), model: form.get("model"), language: form.get("language"), format: form.get("response_format"), size: file.size });
		if (file.size < 8) return new Response("bad audio", { status: 400 });
		return Response.json({ text: `heard ${file.size} bytes in ${file.name}`, language: String(form.get("language") ?? "en"), duration: 1.5, segments: [{ id: 0, text: "heard" }] });
	},
});

const call = async (apiName: string, body: unknown) => {
	const url = new URL(`http://localhost/language-model-service/api/transcription/transcribe/${apiName}`);
	const request = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
	const response = await dispatch(request, url, url.pathname);
	if (!response) throw new Error("unhandled");
	return response;
};
const whisper = (bytes: Uint8Array, language?: string) => ({ attribution: {}, request: { type: "whisper", whisper: { audio: { type: "base64", base64: Buffer.from(bytes).toString("base64") }, verbose: true, ...(language ? { language } : {}) } } });

test("transcribe forwards audio to the provider's speech endpoint and returns its text", async () => {
	const id = `stt-${crypto.randomUUID().slice(0, 8)}`;
	const now = new Date().toISOString();
	await saveProvider({ id, name: id, type: "openai-compatible", baseUrl: `http://localhost:${upstream.port}`, apiKey: "secret-key", keyHint: null, models: ["whisper-1"], createdAt: now, updatedAt: now });
	try {
		await loadProviders();
		const apiName = catalog().find((entry) => entry.provider.id === id)?.apiName;
		if (!apiName) throw new Error("missing transcription model");
		const wav = new Uint8Array([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WAVEfmt "), 1, 2, 3, 4]);
		const response = await call(apiName as string, whisper(wav, "de"));
		expect(response.status).toBe(200);
		const result = await response.json();
		expect(result.type).toBe("whisper");
		expect(result.whisper.audioTranscription).toBe(`heard ${wav.length} bytes in audio.wav`);
		expect(result.whisper.language).toBe("de");
		expect(received.at(-1)).toMatchObject({ auth: "Bearer secret-key", model: "whisper-1", language: "de", format: "verbose_json", size: wav.length });
		const longer = new Uint8Array([...wav, ...wav]);
		expect((await (await call(apiName as string, whisper(longer))).json()).whisper.audioTranscription).toContain(`${longer.length} bytes`);
		expect((await call(apiName as string, whisper(new Uint8Array([1])))).status).toBe(502);
		const usage = getLlmUsageSummary().recent;
		expect(usage.filter((event) => event.providerId === id).map((event) => event.status)).toEqual(["error", "ok", "ok"]);
		expect((await call(apiName as string, { request: { type: "whisper", whisper: { audio: { type: "base64", base64: "" } } } })).status).toBe(400);
		expect((await call("Whisper_large_v3", whisper(wav))).status).toBe(404);
	} finally {
		await removeProvider(id);
		upstream.stop(true);
	}
});
