import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";
import { login, startServer } from "./auth-server";

const database = "fossantir_r10_cdm_publish_request";
let server: Awaited<ReturnType<typeof startServer>>;
let jwt = "";
let cookie = "";

beforeAll(async () => {
	server = await startServer(database, {
		FOSSANTIR_ADMIN_USERNAME: "root",
		FOSSANTIR_ADMIN_PASSWORD: "root password 1",
	});
	const session = await login(server.origin, "root", "root password 1");
	jwt = session.jwt;
	cookie = session.cookie;
}, 180_000);

afterAll(async () => {
	await server.stop();
	const admin = new SQL(server.pg.replace(/\/[^/]+$/, "/postgres"));
	await admin.unsafe(`drop database if exists ${database} with (force)`);
	await admin.close();
}, 30000);

test("cdm publish request tasks persist and their deep link opens the approvals task page", async () => {
	const created = await fetch(`${server.origin}/approvals/api/task-requests/create`, {
		method: "POST",
		headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" },
		body: JSON.stringify({
			taskType: "cdm:publish-request-approval-task",
			title: "publish cdm model",
			reviewers: [],
			subtasks: [{ id: "s1", version: "1" }],
		}),
	});
	expect(created.status).toBe(200);
	const { taskRid } = await created.json();
	expect(taskRid).toBeString();

	const link = await fetch(`${server.origin}/workspace/cdm-app/publish-requests/${taskRid}`, {
		headers: { cookie },
		redirect: "manual",
	});
	expect(link.status).toBe(302);
	const location = link.headers.get("location") ?? "";
	expect(new URL(location, server.origin).pathname).toBe(`/workspace/approvals-app/task/${taskRid}`);

	const page = await fetch(new URL(location, server.origin), { headers: { cookie } });
	expect(page.status).toBe(200);
	expect(await page.text()).toContain("approvals");
}, 60000);
