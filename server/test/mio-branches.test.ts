import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

describe("mio branches", () => {
	let server: Awaited<ReturnType<typeof startServer>>;
	let base: string;
	let headers: Record<string, string>;
	const call = async (method: string, path: string, body?: unknown) => {
		const response = await fetch(`${base}${path}`, {
			method,
			headers,
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		const text = await response.text();
		return { status: response.status, json: text ? JSON.parse(text) : null };
	};

	beforeAll(async () => {
		server = await startServer("fossantir_test_mio_branches", {
			FOSSANTIR_ADMIN_USERNAME: "admin",
			FOSSANTIR_ADMIN_PASSWORD: "random12345678",
		});
		const auth = await login(server.origin, "admin", "random12345678");
		headers = {
			cookie: auth.cookie,
			authorization: `Bearer ${auth.jwt}`,
			"content-type": "application/json",
		};
		const created = await fetch(`${server.origin}/mio/api/media-set`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				name: "branch set",
				mediaSchema: { type: "imagery", imagery: {} },
				parentRid: "ri.compass.main.folder.root",
				transactionPolicy: { type: "transactional", transactional: {} },
			}),
		});
		base = `${server.origin}/mio/api/media-set/${(await created.json()).mediaSetRid}`;
	});

	afterAll(async () => {
		if (server) await server.stop();
	});

	test("default branch, create, resolve, commit views, move, delete", async () => {
		const views = await call("GET", "/views");
		expect(views.json.values).toHaveLength(1);
		const first = views.json.values[0].viewRid;
		const created = await call("POST", "/branches", { branchName: "dev" });
		expect(created.json).toMatchObject({ branchName: "dev", viewRid: first });
		expect((await call("POST", "/branches", { branchName: "dev" })).status).toBe(409);
		const fetched = await call("GET", `/branches/${created.json.branchRid}`);
		expect(fetched.json.branchName).toBe("dev");
		const resolved = await call("PUT", "/resolve-branches", ["master", "dev", "nope"]);
		expect(Object.keys(resolved.json).sort()).toEqual(["dev", "master"]);
		const tx = await call("POST", "/transactions", {});
		const id = tx.json.transactionId ?? tx.json;
		expect((await call("POST", `/transactions/${id}/commit`)).status).toBe(204);
		const after = await call("GET", "/views");
		expect(after.json.values).toHaveLength(2);
		const second = after.json.values[1].viewRid;
		const history = await call("GET", "/reverse-branch-history?branchName=master");
		expect(history.json.values.map((v: { viewRid: string }) => v.viewRid)).toEqual([second, first]);
		const moved = await call("PUT", `/move-branch/dev/${second}`);
		expect(moved.json.viewRid).toBe(second);
		expect((await call("PUT", "/move-branch/dev/ri.mio.main.view.x")).status).toBe(404);
		expect((await call("DELETE", "/branches/master")).status).toBe(400);
		expect((await call("DELETE", "/branches/dev")).status).toBe(204);
		expect((await call("GET", "/branches/dev")).status).toBe(404);
	});

	test("retention", async () => {
		expect((await call("POST", "/update-retention", { days: 3 })).status).toBe(400);
		const enabled = await call("POST", "/enable-retention", { retentionPeriodDays: 30 });
		expect(enabled.json).toMatchObject({ enabled: true, retentionPeriodDays: 30 });
		const updated = await call("POST", "/update-retention", { retentionPeriodDays: 7 });
		expect(updated.json.retentionPeriodDays).toBe(7);
		expect((await call("GET", "")).json.retention.retentionPeriodDays).toBe(7);
	});
});
