import { type Ctx, json, type Service } from "../router";

const prefix = "/pass/api";
const startedAt = Date.now();

const handle = ({ path, method }: Ctx) => {
	const rest = path.slice(prefix.length);
	if (method === "GET" && (rest === "/status" || rest === "/ping"))
		return json({ status: "ok", uptimeMs: Date.now() - startedAt });
	return undefined;
};

export default { name: "pass", prefix, handle } satisfies Service;
