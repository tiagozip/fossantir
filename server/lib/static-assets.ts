import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

type ManifestAsset = { staticUrl?: string; casUrl?: string };
type EntryManifest = { scripts?: ManifestAsset[]; styles?: ManifestAsset[] };

const MANIFEST_META = /name="x-workspace-entry-manifests" content="([^"]*)"/;

const decodeAttribute = (value: string) =>
	value
		.replaceAll("&quot;", '"')
		.replaceAll("&#39;", "'")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&amp;", "&");

export const buildStaticAssetMap = (shellsDir: string) => {
	const map = new Map<string, string>();
	if (!existsSync(shellsDir)) return map;
	for (const file of readdirSync(shellsDir)) {
		if (!file.endsWith(".html")) continue;
		const match = readFileSync(join(shellsDir, file), "utf8").match(
			MANIFEST_META,
		);
		if (!match) continue;
		const manifests = JSON.parse(decodeAttribute(match[1])) as EntryManifest[];
		for (const manifest of manifests) {
			for (const asset of [
				...(manifest.scripts ?? []),
				...(manifest.styles ?? []),
			]) {
				if (asset.staticUrl && asset.casUrl && !map.has(asset.staticUrl))
					map.set(asset.staticUrl, asset.casUrl);
			}
		}
	}
	return map;
};
