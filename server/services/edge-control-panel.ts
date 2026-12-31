import { kvGet } from "../db";
import { enrollmentRid } from "../lib/workspace-settings-store";
import { json, type Service } from "../router";

export const edgeSettings = async () => {
	const settings = await kvGet<{ edgeModeEnabled?: boolean }>("edge-control-panel", enrollmentRid);
	return json({ edgeModeEnabled: settings?.edgeModeEnabled === true });
};

export default {
	name: "edge-control-panel",
	prefix: "/ai-fde/api/control-panel",
	handle: async (ctx) => ctx.method === "GET" && ctx.path === "/ai-fde/api/control-panel/edge-settings" ? edgeSettings() : undefined,
} satisfies Service;
