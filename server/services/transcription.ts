import { currentUser } from "../lib/current-user";
import { failedPrecondition, invalidArgument, resourceNotFound } from "../lib/conjure";
import { findModel, loadProviders, resolveKey } from "../lib/llm-providers";
import { recordLlmUsage } from "../lib/llm-usage";
import { json, type Service } from "../router";

const prefix = "/language-model-service/api/transcription/transcribe";
const maxAudioBytes = 25 * 1024 * 1024;

const mimeOf = (bytes: Uint8Array) => {
	const head = Buffer.from(bytes.slice(0, 12)).toString("latin1");
	if (head.startsWith("RIFF") && head.slice(8, 12) === "WAVE") return ["audio/wav", "audio.wav"];
	if (head.startsWith("OggS")) return ["audio/ogg", "audio.ogg"];
	if (head.startsWith("fLaC")) return ["audio/flac", "audio.flac"];
	if (head.startsWith("ID3") || bytes[0] === 0xff) return ["audio/mpeg", "audio.mp3"];
	if (bytes[0] === 0x1a && bytes[1] === 0x45) return ["audio/webm", "audio.webm"];
	if (head.slice(4, 8) === "ftyp") return ["audio/mp4", "audio.m4a"];
	return ["application/octet-stream", "audio.bin"];
};

export default {
	name: "transcription",
	prefix,
	async handle({ path, method, body }) {
		if (method !== "POST") return undefined;
		const match = path.slice(prefix.length).match(/^\/([^/]+)$/);
		if (!match) return undefined;
		const apiName = decodeURIComponent(match[1]);
		const input = await body();
		const whisper = input?.request?.type === "whisper" ? input.request.whisper : undefined;
		if (!whisper) return invalidArgument("Default:InvalidArgument", { reason: "a whisper request is required" });
		const encoded = whisper.audio?.type === "base64" ? whisper.audio.base64 : undefined;
		if (typeof encoded !== "string" || !encoded) return invalidArgument("Default:InvalidArgument", { reason: "audio must be base64" });
		const audio = new Uint8Array(Buffer.from(encoded, "base64"));
		if (!audio.length || audio.length > maxAudioBytes) return invalidArgument("Default:InvalidArgument", { reason: "audio is empty or too large" });
		await loadProviders();
		const model = findModel(apiName);
		if (!model) return resourceNotFound("LanguageModelService:LanguageModelNotFound", { modelApiName: apiName });
		if (model.provider.type !== "openai-compatible")
			return failedPrecondition("Default:FailedPrecondition", { reason: "the model's provider has no transcription endpoint" });
		const [type, filename] = mimeOf(audio);
		const form = new FormData();
		form.set("model", model.modelId);
		form.set("response_format", whisper.verbose ? "verbose_json" : "json");
		if (typeof whisper.language === "string" && whisper.language) form.set("language", whisper.language);
		form.set("file", new Blob([audio], { type }), filename);
		const key = resolveKey(model.provider);
		const userId = currentUser().id || "anonymous";
		const usage = { userId, providerId: model.provider.id, modelApiName: model.apiName, modelId: model.modelId, inputTokens: 0, outputTokens: 0 };
		try {
			const response = await fetch(`${model.provider.baseUrl.replace(/\/+$/, "")}/audio/transcriptions`, {
				method: "POST",
				headers: key ? { authorization: `Bearer ${key}` } : {},
				body: form,
			});
			if (!response.ok) throw new Error(`upstream answered ${response.status}`);
			const result = (await response.json()) as { text?: string; language?: string; duration?: number; segments?: unknown[] };
			if (typeof result.text !== "string") throw new Error("upstream returned no text");
			await recordLlmUsage({ ...usage, status: "ok" });
			return json({
				type: "whisper",
				whisper: {
					audioTranscription: result.text,
					...(result.language ? { language: result.language } : {}),
					...(typeof result.duration === "number" ? { duration: result.duration } : {}),
					...(Array.isArray(result.segments) ? { segments: result.segments } : {}),
				},
			});
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			await recordLlmUsage({ ...usage, status: "error", error: message });
			return json({ errorCode: "INTERNAL", errorName: "Default:Internal", errorInstanceId: crypto.randomUUID(), parameters: { modelApiName: apiName, reason: message } }, { status: 502 });
		}
	},
} satisfies Service;
