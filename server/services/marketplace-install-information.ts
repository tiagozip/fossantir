import { resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";
import { pipelineSandboxSnapshots } from "./eddie";

const prefix = "/ai-fde/api/marketplace/install-information";

export default {
	name: "marketplace-install-information",
	prefix,
	handle: ({ method, path }) => {
		if (method !== "GET") return undefined;
		const match = path.slice(prefix.length).match(/^\/([^/]+)\/upgrade-version$/);
		if (!match) return undefined;
		const pipelineRid = decodeURIComponent(match[1]);
		const [main] = pipelineSandboxSnapshots(pipelineRid);
		if (!main) return resourceNotFound("Default:NotFound", { pipelineRid });
		const version = (main.snapshot?.snapshot as { marketplaceUpgradeVersion?: unknown } | undefined)?.marketplaceUpgradeVersion;
		return json({ marketplaceUpgradeVersion: typeof version === "string" ? version : null });
	},
} satisfies Service;
