import type { Service } from "../router";
import { handleDatasetPreviewSyncOrAsync } from "./dataset-preview";

const prefix = "/contour/api/dataset-preview";

export default {
	name: "monocle-dataset-preview",
	prefix,
	handle({ path, method, url }) {
		const match = path
			.slice(prefix.length)
			.match(/^\/v2\/([^/]+)\/branches\/([^/]+)\/async$/);
		if (method !== "GET" || !match) return undefined;
		const [, rid, branch] = match;
		return handleDatasetPreviewSyncOrAsync(
			decodeURIComponent(rid),
			decodeURIComponent(branch),
			url,
		);
	},
} satisfies Service;
