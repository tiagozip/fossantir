import { expect, test } from "bun:test";
import { migrate } from "../db";
import { type CurrentUser, userContext } from "../lib/current-user";
import service from "../services/speedtest";

await migrate();
const as = (id: string, isAdmin = false): CurrentUser => ({ id, username: id, displayName: id, email: "", isAdmin });
const call = (user: CurrentUser, method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api/speedtest${path}`);
	return userContext.run(user, async () => (await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => body })) as Response);
};

test("remote network diagnostics only return the caller's own metrics", async () => {
	const tag = crypto.randomUUID();
	const alice = as(`alice-${tag}`);
	const bob = as(`bob-${tag}`);
	await call(alice, "PUT", "/network-metrics", { host: `alice-${tag}.internal`, latency: 5 });
	await call(bob, "PUT", "/network-metrics", { host: `bob-${tag}.internal`, latency: 7 });
	const bobView = JSON.stringify(await (await call(bob, "PUT", "/remote-network-diagnostics", {})).json());
	expect(bobView).toContain(`bob-${tag}.internal`);
	expect(bobView).not.toContain(`alice-${tag}.internal`);
	const adminView = JSON.stringify(await (await call(as(`admin-${tag}`, true), "PUT", "/remote-network-diagnostics", {})).json());
	expect(adminView).toContain(`alice-${tag}.internal`);
});
