import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
const project = `ri.compass.main.folder.rx-${suffix}`;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
let attacker: CurrentUser;
let victim: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const send = async (user: CurrentUser, method: string, path: string, body?: string, type = "application/json") => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: body === undefined ? {} : { "content-type": type }, body });
	return userContext.run(user, async () => (await dispatch(req, url, url.pathname)) ?? new Response(null, { status: 404 }));
};

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	attacker = as(await createUser({ username: `rx-attacker-${suffix}`, isAdmin: false }));
	victim = as(await createUser({ username: `rx-victim-${suffix}`, isAdmin: false }));
	const time = new Date().toISOString();
	resources.push({ rid: project, name: `rx-${suffix}`, type: "compass-project", parent: "ri.compass.main.folder.0", createdBy: attacker.id, createdAt: time, updatedAt: time });
	state.roleGrants[project] = [
		{ role: "compass:manage", principal: { type: "USER", id: attacker.id } },
		{ role: "compass:view", principal: { type: "USER", id: victim.id } },
	];
	await loadServices();
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const script = "<script>fetch('/multipass/api/me')</script>";

test("an html report attachment is not rendered as a page on the app origin", async () => {
	const created = await send(attacker, "POST", "/foundry-report/api/service/v1/create", JSON.stringify({ title: "x", parentRid: project }));
	const rid = (await created.json()).reportRid as string;
	const uploaded = await send(attacker, "POST", `/foundry-report/api/attachments/upload/v2/${rid}?filename=a.html&mediaType=text/html`, script, "text/plain");
	expect(uploaded.status).toBe(200);
	const attachmentRid = (await uploaded.json()).attachmentRid as string;
	const opened = await send(victim, "GET", `/foundry-report/api/attachments/${attachmentRid}`);
	expect(opened.status).toBe(200);
	expect(opened.headers.get("x-content-type-options")).toBe("nosniff");
	expect(opened.headers.get("content-disposition") ?? "").toStartWith("attachment");
	expect(opened.headers.get("content-security-policy") ?? "").toContain("sandbox");
	expect(await opened.text()).toBe(script);
});

test("an unnamed svg upload is not rendered inline either", async () => {
	const uploaded = await send(attacker, "PUT", "/foundry-report/api/attachments/upload/x.svg", "<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>", "image/svg+xml");
	const attachmentRid = (await uploaded.json()) as string;
	const opened = await send(attacker, "GET", `/foundry-report/api/attachments/${attachmentRid}`);
	expect(opened.status).toBe(200);
	expect(opened.headers.get("content-disposition") ?? "").toStartWith("attachment");
	expect(opened.headers.get("content-security-policy") ?? "").toContain("sandbox");
});

test("a png attachment still displays inline", async () => {
	const uploaded = await send(attacker, "PUT", "/foundry-report/api/attachments/upload/x.png", "png", "image/png");
	const attachmentRid = (await uploaded.json()) as string;
	const opened = await send(attacker, "GET", `/foundry-report/api/attachments/${attachmentRid}`);
	expect(opened.headers.get("content-type")).toBe("image/png");
	expect(opened.headers.get("content-disposition") ?? "").toStartWith("inline");
	expect(opened.headers.get("x-content-type-options")).toBe("nosniff");
});
