import { expect, test } from "bun:test";
import { migrate } from "../db";
import type { Ctx } from "../router";
import sparkModuleManager from "../services/spark-module-manager";

await migrate();

const request = async (path: string, method = "GET", body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		body: body === undefined ? undefined : JSON.stringify(body),
		headers: body === undefined ? undefined : { "content-type": "application/json" },
	});
	const ctx: Ctx = {
		path,
		url,
		method,
		req,
		body: async () => body ?? {},
	};
	const response = await sparkModuleManager.handle(ctx);
	expect(response).toBeDefined();
	return response as Response;
};

test("spark module manager installs, updates, lists and deletes module records", async () => {
	const name = `spark test module ${crypto.randomUUID()}`;
	const create = await request("/spark-module-manager/api/modules", "POST", {
		name,
		version: "1.0.0",
		artifacts: [{ path: "main.py", language: "python" }],
	});
	expect(create.status).toBe(200);
	const created = (await create.json()) as Record<string, any>;
	expect(created.rid).toStartWith("ri.spark-module-manager.main.module.");
	expect(created.name).toBe(name);
	expect(created.status).toBe("INSTALLED");
	expect(created.installedAt).toBe(created.createdAt);
	expect(created.createdBy).toBeString();
	expect(created.organizationRid).toBe("ri.multipass..organization.0000");

	const list = await request("/spark-module-manager/api/modules");
	expect(list.status).toBe(200);
	const listed = (await list.json()) as { values: Record<string, any>[]; nextPageToken: string | null };
	expect(listed.nextPageToken).toBeNull();
	expect(listed.values.some((value) => value.rid === created.rid)).toBe(true);

	const read = await request(`/spark-module-manager/api/modules/${encodeURIComponent(created.rid)}`);
	expect(read.status).toBe(200);
	expect(await read.json()).toEqual(created);

	await Bun.sleep(5);
	const update = await request(`/spark-module-manager/api/modules/${encodeURIComponent(created.rid)}`, "PUT", {
		name: `${name} renamed`,
		version: "1.1.0",
	});
	expect(update.status).toBe(200);
	const updated = (await update.json()) as Record<string, any>;
	expect(updated.rid).toBe(created.rid);
	expect(updated.name).toBe(`${name} renamed`);
	expect(updated.version).toBe("1.1.0");
	expect(updated.createdAt).toBe(created.createdAt);
	expect(updated.status).toBe("INSTALLED");
	expect(updated.updatedAt).not.toBe(created.updatedAt);

	const deleted = await request(`/spark-module-manager/api/modules/${encodeURIComponent(created.rid)}`, "DELETE");
	expect(deleted.status).toBe(204);

	const missing = await request(`/spark-module-manager/api/modules/${encodeURIComponent(created.rid)}`);
	expect(missing.status).toBe(404);
});

test("spark module manager rejects invalid modules", async () => {
	const create = await request("/spark-module-manager/api/modules", "POST", { name: "" });
	expect(create.status).toBe(400);
	expect(await create.json()).toEqual({
		errorCode: "INVALID_ARGUMENT",
		errorName: "SparkModuleManagerService:InvalidModule",
		errorInstanceId: expect.any(String),
		parameters: {},
	});
});
