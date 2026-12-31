import { expect, test } from "bun:test";
import { migrate } from "../db";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import type { Service } from "../router";

await migrate();
const { default: allowDeny } = await import("../services/allow-deny-proxy-v2");
const { default: apollo } = await import("../services/apollo");
const { default: creator } = await import("../services/apollo-mm-player-creator");

const suffix = crypto.randomUUID().slice(0, 8);
const as = (user: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin,
});

const call = (user: CurrentUser, service: Service, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	return userContext.run(user, async () => {
		const res = await service.handle({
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

test("an ordinary user cannot add or remove instance allow and deny rules", async () => {
	const user = as(await createUser({ username: `s03-adp-user-${suffix}` }));
	const admin = as(await createUser({ username: `s03-adp-admin-${suffix}` }), true);
	const base = "/allow-deny-proxy-v2/api";
	const added = await call(user, allowDeny, "PUT", `${base}/rules`, { pattern: "*", action: "allow" });
	expect(added.status).toBe(403);
	const rule = await (await call(admin, allowDeny, "PUT", `${base}/rules`, { pattern: `s03-${suffix}.example`, action: "deny" })).json();
	expect((await call(user, allowDeny, "DELETE", `${base}/rules/${rule.id}`)).status).toBe(403);
	const check = await (await call(user, allowDeny, "POST", `${base}/check`, { value: `s03-${suffix}.example` })).json();
	expect(check.decision).toBe("deny");
});

test("an ordinary user cannot provision or stop apollo entities", async () => {
	const user = as(await createUser({ username: `s03-apollo-user-${suffix}` }));
	const admin = as(await createUser({ username: `s03-apollo-admin-${suffix}` }), true);
	const apolloEntityId = `s03-entity-${suffix}`;
	const forged = await call(user, creator, "POST", "/ai-fde/api/mm-player-create-requests", {
		environmentId: `s03-env-${suffix}`,
		apolloEntityId: `s03-forged-${suffix}`,
	});
	expect(forged.status).toBe(403);
	const made = await call(admin, creator, "POST", "/ai-fde/api/mm-player-create-requests", {
		environmentId: `s03-env-${suffix}`,
		apolloEntityId,
		config: { serviceName: "svc", token: "internal" },
	});
	expect(made.status).toBe(200);
	const stop = await call(user, apollo, "POST", `/ai-fde/api/apollo/entities/${apolloEntityId}/stop`, {});
	expect(stop.status).toBe(403);
	const config = await call(user, apollo, "GET", `/ai-fde/api/apollo/entities/${apolloEntityId}/config`);
	expect(config.status).toBe(403);
});

test("a non-owner cannot apply, unapply or delete another user's apollo template", async () => {
	const { default: templates } = await import("../services/apollo-template");
	const owner = as(await createUser({ username: `s03-tpl-owner-${suffix}` }));
	const attacker = as(await createUser({ username: `s03-tpl-attacker-${suffix}` }));
	const base = `/ai-fde/api/template/spaces/s03-${suffix}/templates`;
	const made = await (await call(owner, templates, "POST", base, { name: "svc", replicas: 1 })).json();
	const item = `${base}/${made.templateId}`;
	for (const action of ["apply", "unapply", "update-applications"]) {
		const res = await call(attacker, templates, "POST", `${item}/${action}`, { targetSpaceId: "prod" });
		expect(res.status).toBe(403);
	}
	expect((await call(attacker, templates, "DELETE", item)).status).toBe(403);
	expect((await call(attacker, templates, "PUT", item, { name: "x" })).status).toBe(403);
	const stored = await (await call(owner, templates, "GET", item)).json();
	expect(stored.applications).toEqual([]);
	expect(stored.name).toBe("svc");
});
