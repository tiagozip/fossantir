import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let jwt = "";

const call = (path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		headers: {
			"content-type": "application/json",
			authorization: `Bearer ${jwt}`,
			...(init.headers ?? {}),
		},
	});

const b64 = (text: string) => Buffer.from(text).toString("base64");

beforeAll(async () => {
	server = await startServer("fossantir_hosted_apps_run", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "admin password",
	});
	jwt = (await login(server.origin, "admin", "admin password")).jwt;
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

test("deploy serves files with their content type", async () => {
	const deployed = await call("/fossantir/apps/api/demo-app", {
		method: "PUT",
		body: JSON.stringify({
			files: [
				{ path: "index.html", contentBase64: b64("<h1>hi</h1>") },
				{ path: "js/app.js", contentBase64: b64("console.log(1)") },
			],
		}),
	});
	expect(deployed.status).toBe(200);
	expect((await deployed.json()).files).toEqual(["index.html", "js/app.js"]);

	const index = await call("/fossantir/apps/demo-app/");
	expect(index.headers.get("content-type")).toContain("text/html");
	expect(await index.text()).toBe("<h1>hi</h1>");
	const script = await call("/fossantir/apps/demo-app/js/app.js");
	expect(script.headers.get("content-type")).toContain("javascript");
	const bare = await call("/fossantir/apps/demo-app", { redirect: "manual" });
	expect(bare.status).toBe(302);
	expect((await call("/fossantir/apps/demo-app/missing.js")).status).toBe(404);

	const listed = await (await call("/fossantir/apps/api")).json();
	expect(listed.data.map((app: { name: string }) => app.name)).toContain("demo-app");
});

test("deploy rejects bad paths and a missing index", async () => {
	const traversal = await call("/fossantir/apps/api/demo-app", {
		method: "PUT",
		body: JSON.stringify({ files: [{ path: "../x.html", contentBase64: "" }] }),
	});
	expect(traversal.status).toBe(400);
	const noIndex = await call("/fossantir/apps/api/demo-app", {
		method: "PUT",
		body: JSON.stringify({ files: [{ path: "a.js", contentBase64: "" }] }),
	});
	expect((await noIndex.json()).errorName).toBe("HostedApps:MissingIndex");
});

test("app state round trips through the kv store", async () => {
	const value = { name: "Case", entities: [{ type: "inv_people", pk: "P1" }] };
	expect(
		(
			await call("/fossantir/apps/api/demo-app/state/case-1", {
				method: "PUT",
				body: JSON.stringify({ value }),
			})
		).status,
	).toBe(200);
	expect((await (await call("/fossantir/apps/api/demo-app/state/case-1")).json()).value).toEqual(value);
	const list = await (await call("/fossantir/apps/api/demo-app/state")).json();
	expect(list.data.map((row: { key: string }) => row.key)).toEqual(["case-1"]);
	expect((await call("/fossantir/apps/api/demo-app/state/case-1", { method: "DELETE" })).status).toBe(204);
	expect((await call("/fossantir/apps/api/demo-app/state/case-1")).status).toBe(404);
	expect((await call("/fossantir/apps/api/nope/state/x")).status).toBe(404);
});

test("the investigation demo set links people, organizations and events", async () => {
	const base = "/api/v2/ontologies/fossantir/objects";
	const members = await (await call(`${base}/inv_organizations/O2/links/members`)).json();
	expect(members.data.map((p: { __primaryKey: string }) => p.__primaryKey).sort()).toEqual(["P2", "P3"]);
	const events = await (await call(`${base}/inv_people/P1/links/events`)).json();
	expect(events.data.map((e: { __primaryKey: string }) => e.__primaryKey).sort()).toEqual(["E1", "E9"]);
	const found = await (
		await call(`${base}/inv_people/search`, {
			method: "POST",
			body: JSON.stringify({ where: { type: "containsAnyTerm", value: "markovic" } }),
		})
	).json();
	expect(found.data[0].__primaryKey).toBe("P3");
	const person = await (await call("/api/v2/ontologies/fossantir/objectTypes/inv_people")).json();
	expect(person.displayName).toBe("Person");
});
