import { kvGet, kvSet } from "../db";
import { json, type Service } from "../router";

const service: Service = {
	name: "bootvisor-latest-version",
	prefix: "/ai-fde/api/bootvisor/latest-version",
	handle: async ({ path, method }) => {
		if (path !== service.prefix || method !== "GET") return undefined;
		const configured = await kvGet<{ version: string }>("bootvisor", "latest-version");
		if (configured) return json(configured);
		const initial = { version: process.env.FOSSANTIR_BOOTVISOR_VERSION ?? "1.141.0" };
		await kvSet("bootvisor", "latest-version", initial);
		return json(initial);
	},
};

export const magritteBootvisorLatestVersion: Service = {
	name: "magritte-bootvisor-latest-version",
	prefix: "/magritte-coordinator/api/bootvisor/latest-version",
	handle: (ctx) => service.handle({ ...ctx, path: ctx.path.replace("/magritte-coordinator/api", "/ai-fde/api") }),
};

export default service;
