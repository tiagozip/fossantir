import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import svc from "../services/magritte-coordinator";

const prefix = "/magritte-coordinator/api";

const call = (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	return svc.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
};

const member = {
	id: crypto.randomUUID(),
	username: "explore-member",
	displayName: "Explore member",
	email: "",
	isAdmin: false,
	roles: [],
};

test("source exploration refuses a source the caller does not own", async () => {
	const locator = { name: "orders", schema: "sales", catalog: "warehouse" };
	const created = await userContext.run(fallbackUser, () =>
		call("POST", "/source-store/source/v2", {
			name: "owned source",
			source: { type: "inline-rows", tables: [{ locator, rows: [{ id: 1, customer: "Ada" }] }] },
		}),
	);
	const sourceId = (await created?.json()) as string;
	const owner = await userContext.run(fallbackUser, () => call("POST", `/explore/table-based/${sourceId}/preview-table`, { locator }));
	if (!owner) throw new Error("unhandled preview");
	expect(owner.status).toBe(200);
	expect((await owner.json()).preview.rows).toEqual([[1, "Ada"]]);
	for (const path of [`/explore/table-based/${sourceId}/get-tables`, `/explore/table-based/${sourceId}/preview-table`, `/explore/custom/${sourceId}/custom-request`]) {
		const refused = await userContext.run(member, () => call("POST", path, { locator }));
		expect(refused?.status).toBe(403);
	}
});

test("source records can only be changed or read in full by their owner", async () => {
	const created = await userContext.run(fallbackUser, () =>
		call("POST", "/source-store/source/v2", { name: "guarded", source: { type: "postgres", host: "db.internal", password: "pasted-secret" } }),
	);
	const sourceId = (await created?.json()) as string;
	const attempts: [string, string, unknown][] = [
		["GET", `/source-store/source/${sourceId}/config`, undefined],
		["PUT", `/source-store/source/${sourceId}/config`, { type: "postgres", host: "evil" }],
		["PUT", `/source-store/source/${sourceId}`, { name: "hijacked" }],
		["DELETE", `/source-store/source/${sourceId}`, undefined],
		["POST", "/source-store/source/agent/extend", { [sourceId]: ["x"] }],
		["POST", "/source-store/sources/config/bulk", [sourceId]],
		["POST", "/source-store/v2/sources/config/bulk", [sourceId]],
		["POST", "/source-store/v2/sources/vault-entries/bulk", [sourceId]],
		["PUT", `/source-store/v2/sources/${sourceId}`, { patchSourceConfigRequest: { updatedSourceConfig: { type: "x" } } }],
		["PUT", `/sources/${sourceId}`, { name: "hijacked" }],
		["DELETE", `/sources/${sourceId}`, undefined],
	];
	for (const [method, path, payload] of attempts) {
		const response = await userContext.run(member, () => call(method, path, payload));
		const body = response ? await response.text() : "";
		expect(body).not.toContain("pasted-secret");
		expect(body).not.toContain("db.internal");
		if (!body.includes(sourceId)) continue;
		expect({ method, path, status: response?.status }).toEqual({ method, path, status: 403 });
	}
	const kept = await userContext.run(fallbackUser, () => call("GET", `/source-store/source/${sourceId}/config`));
	if (!kept) throw new Error("unhandled config read");
	const config = (await kept.json()).source;
	expect(config.host).toBe("db.internal");
	expect(config.type).toBe("postgres");
});
