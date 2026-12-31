import { expect, test } from "bun:test";
import { migrate } from "../db";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { connections } from "../lib/store";

await migrate();
const { default: apiGateway } = await import("../services/api-gateway");

const suffix = crypto.randomUUID().slice(0, 8);
const as = (user: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin,
});

const call = (user: CurrentUser, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	return userContext.run(user, async () => {
		const res = await apiGateway.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => payload ?? {},
		});
		if (!res) throw new Error(`unhandled ${method} ${path}`);
		return res;
	});
};

test("an ordinary user cannot read another connection's configuration through the api gateway", async () => {
	const user = as(await createUser({ username: `s03-gw-user-${suffix}` }));
	const rid = `ri.magritte.main.source.s03-${suffix}`;
	connections.push({ rid, name: `s03 ${suffix}`, type: "postgres", config: { url: "postgres://internal-host/db" }, secretRef: "cred:connection/s03" });
	const res = await call(user, "GET", `/api/v2/connectivity/connections/${encodeURIComponent(rid)}/getConfiguration`);
	expect(res.status).toBe(403);
});
