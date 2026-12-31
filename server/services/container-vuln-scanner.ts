import { endpointNotFound } from "../lib/conjure";
import type { Ctx, Service } from "../router";

export default {
	name: "container-vuln-scanner",
	prefix: "/container-vuln-scanner/api",
	handle(ctx: Ctx) {
		if (!ctx.path.startsWith("/container-vuln-scanner/api")) return undefined;
		return endpointNotFound("ContainerVulnScannerService", ctx.method, ctx.path);
	},
} satisfies Service;
