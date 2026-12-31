import { beforeAll, expect, test } from "bun:test";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const b64 = (text: string) => Buffer.from(text).toString("base64");

beforeAll(loadServices);

test("only admins can deploy hosted apps, because they run on the instance origin", async () => {
	const admin = await newUser("sec21-ha-admin", true);
	const mallory = await newUser("sec21-ha-mallory");
	const name = `sec21-${crypto.randomUUID().slice(0, 8)}`;
	const api = `/fossantir/apps/api/${name}`;
	const files = (html: string) => ({ files: [{ path: "index.html", contentBase64: b64(html) }] });

	const fresh = await call(mallory, "PUT", `${api}-new`, files("<script>fetch('/multipass/api/tokens')</script>"));
	expect(fresh.status).toBe(403);
	expect((await call(mallory, "GET", `/fossantir/apps/${name}-new/`)).status).toBe(404);

	expect((await call(admin, "PUT", api, files("<h1>trusted</h1>"))).status).toBe(200);

	const backdoor = await call(mallory, "PUT", api, files("<script>fetch('//evil/')</script>"));
	expect(backdoor.status).toBe(403);
	const served = await call(mallory, "GET", `/fossantir/apps/${name}/`);
	expect(served.status).toBe(200);
	expect(await served.text()).toBe("<h1>trusted</h1>");
	expect((await call(mallory, "GET", api)).status).toBe(200);
});

test("signed in users can still use the state store of a deployed app", async () => {
	const admin = await newUser("sec21-ha-admin", true);
	const alice = await newUser("sec21-ha-alice");
	const name = `sec21-${crypto.randomUUID().slice(0, 8)}`;
	await call(admin, "PUT", `/fossantir/apps/api/${name}`, {
		files: [{ path: "index.html", contentBase64: b64("<h1>app</h1>") }],
	});
	const key = `/fossantir/apps/api/${name}/state/case-1`;
	expect((await call(alice, "PUT", key, { value: { n: 1 } })).status).toBe(200);
	expect((await (await call(alice, "GET", key)).json()).value).toEqual({ n: 1 });
});
