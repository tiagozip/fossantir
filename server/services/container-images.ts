import { visibilityFor } from "../lib/access";
import { json, type Service } from "../router";
import { containers } from "./code-workspaces";

const prefix = "/foundry-container-service/api/images";
const catalog = async () => {
	const visible = await visibilityFor();
	const images = new Map<string, { rid: string; imageType: string; name: string; licenses: unknown[] }>();
	for (const container of containers) {
		if (!visible(container.rid)) continue;
		const spec = container.spec as { imageRid?: string; image?: { rid?: string } } | undefined;
		const rid = spec?.imageRid ?? spec?.image?.rid ?? `ri.foundry-container-service.main.image.${container.kind.toLowerCase()}`;
		const image = images.get(rid) ?? { rid, imageType: container.kind, name: container.kind, licenses: [] };
		if (container.license && !image.licenses.some(license => JSON.stringify(license) === JSON.stringify(container.license))) image.licenses.push(container.license);
		images.set(rid, image);
	}
	return images;
};

export default {
	name: "container-images",
	prefix,
	async handle({ path, method, body, url }) {
		if (path === prefix && ["GET", "POST"].includes(method)) {
			const input = method === "POST" ? await body() : {};
			const ids = Array.isArray(input) ? input : input?.imageRids;
			const types = input?.imageTypes;
			if ((ids !== undefined && (!Array.isArray(ids) || !ids.every(id => typeof id === "string"))) || (types !== undefined && !Array.isArray(types))) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const images = [...(await catalog()).values()].filter(image => (!ids || ids.includes(image.rid)) && (!types || types.includes(image.imageType))).map(({ licenses: _, ...image }) => image);
			return json({ images });
		}
		const match = path.slice(prefix.length).match(/^\/([^/]+)\/licenses$/);
		if (!match || method !== "GET") return undefined;
		const image = (await catalog()).get(decodeURIComponent(match[1]));
		if (!image) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
		const limit = Number(url.searchParams.get("limit") ?? 50);
		const start = Number(url.searchParams.get("pageToken") ?? 0);
		if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(start) || start < 0) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
		return json({ values: image.licenses.slice(start, start + limit), nextPageToken: start + limit < image.licenses.length ? String(start + limit) : null });
	},
} satisfies Service;
