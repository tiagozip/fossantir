import { kvGet, kvSet } from "../db";
import { authorize, READ, WRITE } from "../lib/access";
import { resourceNotFound } from "../lib/conjure";
import { readDocuments } from "../lib/app-config-store";
import { type Ctx, json, type Service } from "../router";

const config = "appconfig-gaia-mt-ns-config";
type Overlay = Record<string, unknown> & { id: string; name: string; namespaceRid: string; rid: string; refreshedAt?: string };

const configured = async () => {
	const documents = await readDocuments();
	const overlays: Overlay[] = [];
	for (const [key, revisions] of Object.entries(documents)) {
		if (!key.startsWith(`${config}|namespace:`)) continue;
		const namespaceRid = key.split("|")[1].slice("namespace:".length);
		const content = revisions[0]?.content as Record<string, unknown> | undefined;
		const values = content?.dataOverlays;
		if (!Array.isArray(values)) continue;
		for (const [index, value] of values.entries()) {
			if (!value || typeof value !== "object" || Array.isArray(value)) continue;
			const item = value as Record<string, unknown>;
			const name = String(item.name ?? item.id ?? `overlay-${index + 1}`);
			const id = String(item.id ?? name);
			overlays.push({ ...item, id, name, namespaceRid, rid: String(item.rid ?? `ri.gaia.main.data-overlay.${encodeURIComponent(namespaceRid)}.${encodeURIComponent(id)}`) });
		}
	}
	return overlays;
};

const all = async (operation: string) => {
	const values = await configured();
	const authorized = await Promise.all(values.map(async (overlay) => (await authorize(overlay.namespaceRid, operation)).allowed));
	return Promise.all(values.filter((_, index) => authorized[index]).map(async (overlay) => ({ ...overlay, ...(await kvGet<Partial<Overlay>>("data-overlays", `${overlay.namespaceRid}|${overlay.id}`)) })));
};

const requested = (body: unknown) => {
	if (Array.isArray(body)) return body.map(String);
	if (!body || typeof body !== "object") return [];
	const value = body as Record<string, unknown>;
	const ids = value.dataOverlayIds ?? value.ids ?? value.names ?? value.dataOverlayNames;
	return Array.isArray(ids) ? ids.map(String) : [];
};

const refresh = async (overlay: Overlay) => {
	const refreshedAt = new Date().toISOString();
	await kvSet("data-overlays", `${overlay.namespaceRid}|${overlay.id}`, { refreshedAt });
	return { ...overlay, refreshedAt };
};

const handler = (prefix: string): Service["handle"] => async ({ path, method, body, url }: Ctx) => {
	const rest = `/dataOverlay${path.slice(prefix.length)}`;
	const overlays = await all(rest.endsWith("/refresh") ? WRITE : READ);
	if (rest === "/dataOverlay/overlays/all" && method === "GET") return json({ dataOverlays: overlays });
	if (rest === "/dataOverlay/overlays" && method === "POST") {
		const ids = requested(await body());
		return json({ dataOverlays: ids.map((id) => overlays.find((overlay) => overlay.id === id || overlay.rid === id)).filter(Boolean) });
	}
	if (rest === "/dataOverlay/rids" && method === "POST") {
		const namespaceRid = url.searchParams.get("namespaceRid");
		const names = requested(await body());
		return json({ rids: Object.fromEntries(names.flatMap((name) => {
			const overlay = overlays.find((item) => item.name === name && (!namespaceRid || item.namespaceRid === namespaceRid));
			return overlay ? [[name, overlay.rid]] : [];
		})) });
	}
	if (rest === "/dataOverlay/overlays/refresh" && method === "POST") {
		const ids = requested(await body());
		return json({ dataOverlays: await Promise.all(overlays.filter((overlay) => ids.includes(overlay.id) || ids.includes(overlay.rid)).map(refresh)) });
	}
	const overlayMatch = /^\/dataOverlay\/overlay\/([^/]+)(\/refresh)?$/.exec(rest);
	if (overlayMatch && ((!overlayMatch[2] && method === "GET") || (overlayMatch[2] && method === "POST"))) {
		const id = decodeURIComponent(overlayMatch[1]);
		const overlay = overlays.find((item) => item.id === id || item.rid === id);
		if (!overlay) return resourceNotFound("DataOverlays:OverlayNotFound", { dataOverlayId: id });
		return json(overlayMatch[2] ? await refresh(overlay) : overlay);
	}
	const ridMatch = /^\/dataOverlay\/rid\/([^/]+)$/.exec(rest);
	if (ridMatch && method === "GET") {
		const name = decodeURIComponent(ridMatch[1]);
		const namespaceRid = url.searchParams.get("namespaceRid");
		const overlay = overlays.find((item) => item.name === name && (!namespaceRid || item.namespaceRid === namespaceRid));
		return overlay ? json({ rid: overlay.rid }) : resourceNotFound("DataOverlays:OverlayNotFound", { dataOverlayName: name });
	}
	return undefined;
};

export const aiFdeDataOverlays = { name: "ai-fde-data-overlays", prefix: "/ai-fde/api/dataOverlay", handle: handler("/ai-fde/api/dataOverlay") } satisfies Service;
export default { name: "activity-data-overlays", prefix: "/activity/api/dataOverlay", handle: handler("/activity/api/dataOverlay") } satisfies Service;
