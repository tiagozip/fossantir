import { kvGet } from "../db";
import { namespaces } from "../lib/fusion-functions";
import { json, type Service } from "../router";

export const aiFdeNamespaces: Service = {
	name: "ai-fde-namespaces",
	prefix: "/ai-fde/api/namespaces",
	handle: async ({ path, method }) => {
		if (path !== aiFdeNamespaces.prefix || method !== "GET") return undefined;
		const enabledExperimental = (await kvGet<string[]>("fusion", "enabled-experimental")) ?? [];
		return json({ namespaces, enabledExperimental });
	},
};
