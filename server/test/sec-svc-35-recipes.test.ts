import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let attacker: CurrentUser;
let victim: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: data === undefined ? {} : { "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response(null, { status: 404 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	attacker = as(await createUser({ username: `rc-attacker-${suffix}`, isAdmin: false }));
	victim = as(await createUser({ username: `rc-victim-${suffix}`, isAdmin: false }));
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const notify = async (unit: Record<string, unknown>) => {
	const created = await call(attacker, "PUT", "/recipes/api/workflow/create", { name: `wf-${suffix}`, schedule: { type: "manual" }, units: [unit] });
	expect(created.status).toBe(200);
	const rid = (await created.json()).workflow.rid as string;
	expect((await call(attacker, "GET", `/recipes/api/workflow/${rid}/execute`)).status).toBe(204);
	const listed = await call(victim, "GET", "/notifications/api/notifications?pageLimit=100");
	const values = (await listed.json()).values as { notification: { arguments: { workflowId: string; data: { buttonParameters?: { buttonLink: string } } } } }[];
	return values.filter((value) => value.notification.arguments.workflowId === rid).map((value) => value.notification.arguments.data);
};

test("a recipe cannot deliver a javascript: button link to a recipient", async () => {
	const delivered = await notify({ type: "notification", notification: { recipients: [victim.id], title: "hi", buttonLink: "javascript:fetch('/multipass/api/me')", buttonText: "Open" } });
	expect(delivered.length).toBe(1);
	expect(JSON.stringify(delivered)).not.toContain("javascript:");
});

test("a recipe email button with a data: link is not delivered as a link", async () => {
	const delivered = await notify({ type: "email", email: { recipients: [victim.id], subject: "s", body: [{ type: "button", button: { text: "x", link: "data:text/html,<script>alert(1)</script>" } }] } });
	expect(delivered.length).toBe(1);
	expect(JSON.stringify(delivered)).not.toContain("data:text/html");
});

test("http and relative button links still reach the recipient", async () => {
	const web = await notify({ type: "notification", notification: { recipients: [victim.id], title: "hi", buttonLink: "https://example.com/a", buttonText: "Open" } });
	expect(web[0].buttonParameters?.buttonLink).toBe("https://example.com/a");
	const local = await notify({ type: "notification", notification: { recipients: [victim.id], title: "hi", buttonLink: "/workspace/compass", buttonText: "Open" } });
	expect(local[0].buttonParameters?.buttonLink).toBe("/workspace/compass");
});

test("a recipe cannot be wired to a dataset the author cannot read, even with a large body", async () => {
	const { resources } = await import("../lib/store");
	const dataset = `ri.foundry.main.dataset.rc-${suffix}`;
	const time = new Date().toISOString();
	resources.push({ rid: dataset, name: `rc-${suffix}`, type: "dataset", parent: "ri.compass.main.folder.0", createdBy: victim.id, createdAt: time, updatedAt: time });
	const payload = {
		name: `wf-${suffix}`,
		schedule: { type: "eventBased", eventBased: { type: "datasetUpdate", datasetUpdate: { datasetRid: dataset } } },
		units: [{ type: "notification", notification: { recipients: [attacker.id], title: "t", dataset: { rid: dataset } } }],
		padding: "x".repeat(1_100_000),
	};
	const text = JSON.stringify(payload);
	const url = new URL("http://localhost/recipes/api/workflow/create");
	const req = new Request(url, { method: "PUT", headers: { "content-type": "application/json", "content-length": String(text.length) }, body: text });
	const response = await userContext.run(attacker, async () => (await dispatch(req, url, url.pathname)) ?? new Response(null, { status: 404 }));
	expect(response.status).toBeGreaterThanOrEqual(400);
	const mine = await call(attacker, "GET", "/recipes/api/workflow/me");
	const hits = ((await mine.json()) as { workflow: { metadata: { associatedResources: { rid: string }[] }; schedule: unknown } }[]).filter((entry) => JSON.stringify(entry.workflow).includes(dataset));
	expect(hits.length).toBe(0);
});
