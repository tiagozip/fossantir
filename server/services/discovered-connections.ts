import { pg } from "../db";
import { json, type Service } from "../router";
import { connectionAllowed } from "./oql-databases";

const handle: Service["handle"] = async ({ method, path }) => {
	if (method !== "GET" || !/^\/(?:foundry-oql|ai-fde)\/api\/discovered-connections$/.test(path)) return undefined;
	const connections = await pg`select rid, name from connections order by name, rid`;
	const visible: Array<[string, string]> = [];
	for (const { rid, name } of connections) {
		if (await connectionAllowed(rid)) visible.push([rid, name]);
	}
	return json(Object.fromEntries(visible));
};

export const foundryOqlDiscovery = { name: "foundry-oql-discovery", prefix: "/foundry-oql/api/discovered-connections", handle } satisfies Service;
export default { name: "discovered-connections", prefix: "/ai-fde/api/discovered-connections", handle } satisfies Service;
