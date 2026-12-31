import { expect, test } from "bun:test";
import { migrate } from "../db";
import { append, refreshAppConfigs } from "../lib/app-config-store";
import activity, { aiFdeDataOverlays as ai } from "../services/data-overlays";

await migrate();
const namespace = `ri.compass.main.folder.${crypto.randomUUID()}`;
const id = `overlay-${crypto.randomUUID()}`;
const name = `map-${crypto.randomUUID()}`;
const call = async (path: string, method = "GET", input?: unknown) => {
	const url = new URL(path, "http://localhost");
	const service = path.startsWith("/activity/api") ? activity : ai;
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => input });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("overlays resolve from namespace configuration and refresh persistently", async () => {
	append("appconfig-gaia-mt-ns-config", `namespace:${namespace}`, `config-${id}`, {
		content: { dataOverlays: [{ id, name, color: "blue" }] }, author: "admin", timestamp: new Date().toISOString(), message: null,
	});
	await refreshAppConfigs();
	const original = await call(`/activity/api/dataOverlay/overlay/${id}`);
	expect(original.color).toBe("blue");
	expect((await call(`/activity/api/dataOverlay/rid/${name}?namespaceRid=${namespace}`)).rid).toBe(original.rid);
	expect((await call("/ai-fde/api/dataOverlay/overlays/all")).dataOverlays.some((overlay: { id: string }) => overlay.id === id)).toBe(true);
	expect((await call("/ai-fde/api/dataOverlay/overlays", "POST", { dataOverlayIds: [id, "missing"] })).dataOverlays.map((overlay: { id: string }) => overlay.id)).toEqual([id]);
	expect((await call(`/ai-fde/api/dataOverlay/rids?namespaceRid=${namespace}`, "POST", { names: [name] })).rids[name]).toBe(original.rid);
	const refreshed = await call(`/ai-fde/api/dataOverlay/overlay/${id}/refresh`, "POST");
	expect(refreshed.refreshedAt).toBeString();
	expect((await call(`/activity/api/dataOverlay/overlay/${id}`)).refreshedAt).toBe(refreshed.refreshedAt);
	const batch = await call("/ai-fde/api/dataOverlay/overlays/refresh", "POST", { dataOverlayIds: [id] });
	expect(batch.dataOverlays[0].id).toBe(id);
});
