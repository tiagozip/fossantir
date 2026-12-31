import { file } from "bun";
import { join } from "path";
import type { Ctx, Service } from "../router";

const prefix = "/assets/dyn/map-core-data";
const dir = join(import.meta.dir, "..", "data", "map-core-data");
const types: Record<string, string> = {
	png: "image/png",
	json: "application/json; charset=utf-8",
};

export default {
	name: "map-core-data",
	prefix,
	async handle({ path, method }: Ctx) {
		if (method !== "GET") return undefined;
		const match = path
			.slice(prefix.length)
			.match(/^\/sprite-sheets\/(blueprint)\.(png|json)$/);
		if (!match) return new Response("not found", { status: 404 });
		const asset = file(join(dir, `${match[1]}.${match[2]}`));
		if (!(await asset.exists()))
			return new Response("not found", { status: 404 });
		return new Response(asset, {
			headers: {
				"content-type": types[match[2]],
				"cache-control": "public, max-age=3600",
			},
		});
	},
} satisfies Service;
