import { expect, test } from "bun:test";
import { migrate } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import type { Service } from "../router";

await migrate();
const { default: svc } = await import("../services/enrollment-resources");

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await (svc as Service).handle({
		url,
		path,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	const text = await response?.text();
	return { status: response?.status, body: text ? JSON.parse(text) : undefined };
};

test("enrollment queue limits persist across reads", async () => {
	const enrollmentRid = `ri.control-panel.main.enrollment.${crypto.randomUUID()}`;
	const path = `/resource-policy-manager/api/enrollment-resources/${enrollmentRid}/queues/limits`;

	const initial = await call("GET", path);
	expect(initial.status).toBe(200);
	expect(initial.body).toEqual({ limit: null });

	const limit = {
		resourceQueuesLimit: { count: 32 },
		resourceQueuesGpuLimit: { count: 4 },
		resourceQueuesPermitLimit: { count: 16 },
		resourceQueuesTypedGpuLimits: {},
	};
	const updated = await call("PUT", path, { limit });
	expect(updated.status).toBe(200);
	expect(updated.body.limit).toEqual(limit);

	const reader = { ...fallbackUser, isAdmin: false, roles: [] };
	await userContext.run(reader, async () => {
		expect((await call("GET", path)).body).toEqual({ limit });
		expect((await call("PUT", path, { limit })).status).toBe(403);
	});

	const fetched = await call("GET", path);
	expect(fetched.status).toBe(200);
	expect(fetched.body).toEqual({ limit });

	const otherPath = `/resource-policy-manager/api/enrollment-resources/ri.control-panel.main.enrollment.${crypto.randomUUID()}/queues/limits`;
	expect(await call("GET", otherPath)).toEqual(initial);
	const replacement = { ...limit, resourceQueuesLimit: { count: 12 } };
	expect((await call("PUT", path, { limit: replacement })).status).toBe(200);
	expect(await call("GET", path)).toEqual({ status: 200, body: { limit: replacement } });

	const invalid = await call("PUT", path, {});
	expect(invalid.status).toBe(400);
	expect(await call("GET", path)).toEqual({ status: 200, body: { limit: replacement } });
});
