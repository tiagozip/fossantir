import { beforeAll, expect, test } from "bun:test";
import { createOrganization, setOrganizationMembers } from "../lib/access";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

beforeAll(async () => {
	await loadServices();
});

const member = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false };
const outsider = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false };
for (const user of [member, outsider])
	setOrganizationMembers(createOrganization(`Lock ${user.id}`).rid, [user.id]);

const send = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

const data = async (path: string, method = "GET", payload?: unknown) => {
	const response = await send(path, method, payload);
	expect(response.status).toBe(200);
	return response.json();
};

test("another organization cannot read an analysis lock", async () => {
	const rid = await userContext.run(member, async () => {
		const created = await data("/contour/api/analyses/create-analysis/v3?name=Locked", "POST");
		await data(`/contour/api/lock/${created.rid}/session/one/acquire-analysis-lock`, "POST");
		return created.rid as string;
	});
	const status = `/contour/api/lock/${rid}/get-analysis-lock-status`;
	await userContext.run(outsider, async () => {
		expect([403, 404]).toContain((await send(status)).status);
	});
	await userContext.run(member, async () => {
		expect(await data(status)).toEqual({ type: "held", held: { owner: member.id } });
	});
});
