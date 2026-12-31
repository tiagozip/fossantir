import { spawnSync } from "node:child_process";
import { invalidArgument } from "../lib/conjure";
import { type Ctx, json, type Service } from "../router";

const prefix = "/mio/api";
let probed: string | undefined;
const ffmpegFilters = () => {
	if (probed !== undefined) return probed;
	const filters = spawnSync("ffmpeg", ["-hide_banner", "-filters"], { encoding: "utf8", timeout: 60_000, maxBuffer: 1024 * 1024 });
	if (filters.error || filters.status !== 0) return undefined;
	probed = filters.stdout;
	return probed;
};
export default {
	name: "transformation-support",
	prefix,
	async handle({ path, method, body }: Ctx) {
		if (method !== "POST" || path !== `${prefix}/transformation/can-transformation-run`)
			return undefined;
		const transformation = await body();
		if (!transformation || typeof transformation.type !== "string")
			return invalidArgument("Default:InvalidArgument", { field: "type" });
		const type = transformation.type;
		const local = new Set(["image", "tiledFormatToImage", "dicomToImage", "emailToText"]);
		if (local.has(type)) return json(true);
		if (type !== "audioToText" && type !== "videoToImage") return json(false);
		const filters = ffmpegFilters();
		if (filters === undefined) return json(false);
		if (type === "videoToImage") return json(filters.includes("thumbnail"));
		const operation = transformation.audioToText?.operation?.type;
		return json(operation === "waveform" && filters.includes("showwaves"));
	},
} satisfies Service;
