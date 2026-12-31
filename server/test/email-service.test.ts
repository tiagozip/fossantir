import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { suppressEmail } from "../services/email-service";

await loadServices();

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			body: body === undefined ? undefined : JSON.stringify(body),
			headers: body === undefined ? undefined : { "content-type": "application/json" },
		}),
		url,
		url.pathname,
	);
	expect(response).toBeDefined();
	return response as Response;
};

test("email administration requires a platform administrator", async () => {
	const reader = { ...fallbackUser, isAdmin: false, roles: ["organization-user-administrator"] };
	await userContext.run(reader, async () => {
		for (const [method, path] of [["GET", "suppression"], ["GET", "sentinel"], ["POST", "sentinel"]]) {
			expect((await call(method, `/email-service/api/${path}/org`)).status).toBe(403);
		}
	});
});

test("email-service suppression reads, paginates and removes persisted addresses", async () => {
	const org = `ri.multipass.main.organization.${crypto.randomUUID()}`;
	await suppressEmail(org, "first@example.com");
	await suppressEmail(org, "second@example.com");
	await suppressEmail(org, "first@example.com");
	await suppressEmail(`${org}-other`, "first@example.com");
	const suppression = await call("GET", `/email-service/api/suppression/${org}?pageSize=1`);
	expect(suppression.status).toBe(200);
	expect(await suppression.json()).toEqual({ response: ["first@example.com"], nextPageToken: "1" });
	expect(await (await call("GET", `/email-service/api/suppression/${org}?pageSize=1&pageToken=1`)).json()).toEqual({ response: ["second@example.com"], nextPageToken: null });
	expect((await call("DELETE", `/email-service/api/suppression/${org}?emailAddress=first%40example.com`)).status).toBe(204);
	expect((await (await call("GET", `/email-service/api/suppression/${org}`)).json()).response).toEqual(["second@example.com"]);
	expect((await (await call("GET", `/email-service/api/suppression/${org}-other`)).json()).response).toEqual(["first@example.com"]);
	const { kvGet } = await import("../db");
	expect(await kvGet("email-service:suppression", org)).toEqual(["second@example.com"]);
	expect((await call("DELETE", `/email-service/api/suppression/${org}?emailAddress=missing%40example.com`)).status).toBe(204);
	expect(await kvGet("email-service:suppression", org)).toEqual(["second@example.com"]);
	expect((await call("DELETE", `/email-service/api/suppression/${org}?emailAddress=second%40example.com`)).status).toBe(204);
	expect(await (await call("GET", `/email-service/api/suppression/${org}`)).json()).toEqual({ response: [], nextPageToken: null });
	expect(await kvGet("email-service:suppression", org)).toEqual([]);
});

test("email-service sentinel rules can be created, listed and deleted", async () => {
	const orgRid = `ri.multipass.main.organization.email-${crypto.randomUUID()}`;
	expect((await call("POST", `/email-service/api/sentinel/${orgRid}`, "")).status).toBe(400);
	const created = await call("POST", `/email-service/api/sentinel/${orgRid}`, " *.example.com ");
	expect(created.status).toBe(200);
	const rule = (await created.json()) as { id: string; value: string };
	expect(rule.value).toBe("*.example.com");
	expect(rule.id).toBeString();

	const listed = await call("GET", `/email-service/api/sentinel/${orgRid}`);
	expect(await listed.json()).toContainEqual(rule);

	const { kvGet } = await import("../db");
	expect(await kvGet("email-service:sentinel", `${orgRid}:${rule.id}`)).toEqual(rule);
	const other = await (await call("POST", `/email-service/api/sentinel/${orgRid}-other`, "other.example.com")).json();
	const missing = await call("DELETE", `/email-service/api/sentinel/${orgRid}-other/${rule.id}`);
	expect(missing.status).toBe(404);
	expect((await missing.json()).errorName).toBe("EmailSentinel:RuleNotFound");
	expect(await (await call("GET", `/email-service/api/sentinel/${orgRid}`)).json()).toContainEqual(rule);
	const deleted = await call("DELETE", `/email-service/api/sentinel/${orgRid}/${rule.id}`);
	expect(deleted.status).toBe(204);

	const afterDelete = await call("GET", `/email-service/api/sentinel/${orgRid}`);
	expect(await afterDelete.json()).not.toContainEqual(rule);
	expect(await kvGet("email-service:sentinel", `${orgRid}:${rule.id}`)).toBeUndefined();
	const replacement = await (await call("POST", `/email-service/api/sentinel/${orgRid}`, "replacement.example.com")).json();
	expect(replacement.id).not.toBe(rule.id);
	expect(await (await call("GET", `/email-service/api/sentinel/${orgRid}`)).json()).toEqual([replacement]);
	const repeated = await call("DELETE", `/email-service/api/sentinel/${orgRid}/${rule.id}`);
	expect(repeated.status).toBe(404);
	expect((await repeated.json()).errorName).toBe("EmailSentinel:RuleNotFound");
	expect(await (await call("GET", `/email-service/api/sentinel/${orgRid}-other`)).json()).toEqual([other]);
	await call("DELETE", `/email-service/api/sentinel/${orgRid}-other/${other.id}`);
	await call("DELETE", `/email-service/api/sentinel/${orgRid}/${replacement.id}`);
});
