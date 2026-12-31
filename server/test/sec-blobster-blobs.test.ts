import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let alice: CurrentUser;
let mallory: CurrentUser;

const as = (u: { id: string; username: string }): CurrentUser => ({ id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false });

const call = async (user: CurrentUser, method: string, path: string, data?: BodyInit) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, headers: data === undefined ? {} : { "content-type": "text/plain" }, body: data });
	const response = await userContext.run(user, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

beforeAll(async () => {
	await loadServices();
	alice = as(await createUser({ username: `sbl-alice-${suffix}`, isAdmin: false }));
	mallory = as(await createUser({ username: `sbl-mallory-${suffix}`, isAdmin: false }));
});

test("a blobster attachment owned by another user cannot be read through the generic salt and foundry routes", async () => {
	const uploaded = await call(alice, "POST", "/blobster/api/attachments/upload?filename=plan.txt&contentType=text/plain", "alice confidential bytes");
	expect(uploaded.status).toBe(200);
	const rid = (await uploaded.json()).attachmentRid as string;

	expect((await call(mallory, "GET", `/blobster/api/attachments/${rid}`)).status).toBe(404);

	for (const path of [`/blobster/api/salt/${rid}`, `/blobster/api/salt/${rid}/token`, `/blobster/api/foundry/${rid}`, `/ai-fde/api/salt/${rid}`]) {
		const leaked = await call(mallory, "GET", path);
		const text = await leaked.text();
		expect(text).not.toContain("alice confidential");
		expect(leaked.status).toBe(404);
	}

	expect(await (await call(alice, "GET", `/blobster/api/salt/${rid}/token`)).text()).toBe("alice confidential bytes");
});
