import { kvSet } from "../db";
import { requireWrite } from "../lib/access";
import { resourceNotFound } from "../lib/conjure";
import { type Service, json } from "../router";
import { automationSettings } from "./automation";
import { installationByRid } from "./marketplace-install";

const prefix = "/marketplace/api/automation/status/block-set-installations";
const service: Service = {
	name: "automatic-upgrades-status",
	prefix,
	handle: async (ctx) => {
		const parts = ctx.path.slice(prefix.length).split("/").filter(Boolean);
		if (parts.length < 1 || parts.length > 2) return;
		const rid = parts[0];
		const installation = installationByRid(rid);
		if (!installation) return resourceNotFound(undefined, { installationRid: rid });
		if (ctx.method === "POST" && parts[1] === "resume") {
			await requireWrite(rid, installation.projectRid);
			const settings = await automationSettings(rid);
			await kvSet("installation-automation-settings", rid, { ...settings, isAutoUpgradeEnabled: true, automaticUpgradesEnabled: true });
			await kvSet("installation-automation-status", rid, { resumedAt: new Date().toISOString() });
			return new Response(null, { status: 204 });
		}
		if (ctx.method !== "GET" || parts.length !== 1) return;
		const settings = await automationSettings(rid);
		const enabled = settings.isAutoUpgradeEnabled ?? settings.automaticUpgradesEnabled ?? false;
		const constraintFailures = enabled ? [] : [{ type: "automationDisabled", automationDisabled: {} }];
		const status = constraintFailures.length ? { type: "failedConstraints", failedConstraints: { constraintFailures } } : { type: "processing", processing: {} };
		return json({ status });
	},
};
export default service;
