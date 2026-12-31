import { describe, expect, test, beforeAll, afterAll } from "bun:test";
import { join } from "path";
import { existsSync, rmSync } from "fs";

process.env.FOSSANTIR_PG = "postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_wf_todo_webhooks_1";
process.env.FOSSANTIR_DATA_DIR = join(import.meta.dir, "../../data-test-webhooks");

import webhooksService from "./webhooks";
import { type Ctx } from "../router";
import { migrate, pg } from "../db";
import { webhooks } from "../lib/store";

describe("Webhooks Service", () => {
	beforeAll(async () => {
		await migrate();
		await pg`delete from webhooks`;
		webhooks.length = 0;
	});

	afterAll(async () => {
		if (existsSync(process.env.FOSSANTIR_DATA_DIR!)) {
			rmSync(process.env.FOSSANTIR_DATA_DIR!, { recursive: true, force: true });
		}
	});

	const request = async (method: string, path: string, body?: any) => {
		const url = new URL(`http://localhost${path}`);
		const req = new Request(url, {
			method,
			...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}),
		});
		const ctx: Ctx = {
			req,
			url,
			path,
			method,
			body: async () => body ?? {},
		};
		const response = await webhooksService.handle(ctx);
		if (!response) return undefined;
		if (response.status === 204) return { status: 204, body: null };
		return { status: response.status, body: await response.json() };
	};

	test("crud webhooks", async () => {
		const listEmpty = await request("GET", "/webhooks/api/webhooks");
		expect(listEmpty?.status).toBe(200);
		expect(listEmpty?.body.values).toEqual([]);

		const created = await request("POST", "/webhooks/api/webhooks", {
			name: "Test Webhook",
			url: "https://example.com/hook",
		});
		expect(created?.status).toBe(200);
		expect(created?.body.name).toBe("Test Webhook");
		expect(created?.body.url).toBe("https://example.com/hook");

		const rid = created?.body.rid;

		const list = await request("GET", "/webhooks/api/webhooks");
		expect(list?.status).toBe(200);
		expect(list?.body.values).toHaveLength(1);

		const get = await request("GET", `/webhooks/api/webhooks/${rid}`);
		expect(get?.status).toBe(200);
		expect(get?.body.name).toBe("Test Webhook");

		const updated = await request("PUT", `/webhooks/api/webhooks/${rid}`, {
			name: "Updated Webhook",
			url: "https://example.com/hook",
		});
		expect(updated?.status).toBe(200);
		expect(updated?.body.name).toBe("Updated Webhook");

		const del = await request("DELETE", `/webhooks/api/webhooks/${rid}`);
		expect(del?.status).toBe(204);

		const listEmptyAfter = await request("GET", "/webhooks/api/webhooks");
		expect(listEmptyAfter?.status).toBe(200);
		expect(listEmptyAfter?.body.values).toEqual([]);
	});
});
