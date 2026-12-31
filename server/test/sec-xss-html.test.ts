import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let admin = { jwt: "" };
let bob = { jwt: "" };

const call = (who: { jwt: string }, path: string, init: RequestInit = {}) =>
	fetch(`${server.origin}${path}`, {
		...init,
		headers: { authorization: `Bearer ${who.jwt}`, ...(init.headers ?? {}) },
	});

beforeAll(async () => {
	server = await startServer("fossantir_sec_xss_html", {
		FOSSANTIR_ADMIN_USERNAME: "admin",
		FOSSANTIR_ADMIN_PASSWORD: "admin password",
	});
	admin = await login(server.origin, "admin", "admin password");
	const created = await call(admin, "/fossantir/api/admin/users", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ username: "bob", password: "bob password 1" }),
	});
	expect(created.status).toBe(200);
	bob = await login(server.origin, "bob", "bob password 1");
	expect(bob.response.status).toBe(200);
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

test("a report attachment never comes back as html", async () => {
	const upload = await call(bob, "/foundry-report/api/attachments/upload/pwn.html", {
		method: "PUT",
		headers: { "content-type": "text/html" },
		body: "<script>document.title='pwned'</script>",
	});
	expect(upload.status).toBe(200);
	const rid = (await upload.json()) as string;
	const fetched = await call(admin, `/foundry-report/api/attachments/${rid}`);
	expect(fetched.status).toBe(200);
	expect(fetched.headers.get("content-type")).not.toContain("text/html");
	expect(fetched.headers.get("content-type")).toBe("application/octet-stream");
	expect(fetched.headers.get("content-disposition")).toContain("attachment");
	expect(fetched.headers.get("x-content-type-options")).toBe("nosniff");
	expect(await fetched.text()).toContain("document.title");

	const image = await call(bob, "/foundry-report/api/attachments/upload/pixel.png", {
		method: "PUT",
		headers: { "content-type": "image/png" },
		body: Buffer.from(
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
			"base64",
		),
	});
	const imageRid = (await image.json()) as string;
	const served = await call(admin, `/foundry-report/api/attachments/${imageRid}`);
	expect(served.headers.get("content-type")).toBe("image/png");
	expect(served.headers.get("content-disposition")).toBeNull();
});

test("an s3 object is never served as a live html document", async () => {
	const put = await call(bob, "/io/s3/api/flights/evil.html?branch=master", {
		method: "PUT",
		headers: { "content-type": "text/html" },
		body: "<script>document.title='pwned'</script>",
	});
	expect(put.status).toBe(200);
	const fetched = await call(bob, "/io/s3/api/flights/evil.html?branch=master");
	expect(fetched.status).toBe(200);
	expect(fetched.headers.get("content-disposition")).toContain("attachment");
	expect(fetched.headers.get("content-security-policy")).toContain("sandbox");
	expect(fetched.headers.get("x-content-type-options")).toBe("nosniff");
	expect(await fetched.text()).toContain("document.title");
});

test("the data proxy html table escapes cell values", async () => {
	const put = await call(bob, "/io/s3/api/flights/cells.csv?branch=xss-html", {
		method: "PUT",
		headers: { "content-type": "text/csv" },
		body: 'a,b\n<img src=x onerror=alert(1)>,"plain"\n',
	});
	expect(put.status).toBe(200);
	const table = await call(
		bob,
		"/foundry-data-proxy/api/dataproxy/datasets/ri.foundry.main.dataset.flights/branches/xss-html/html",
		{ method: "POST" },
	);
	expect(table.status).toBe(200);
	const html = await table.text();
	expect(html).toContain("<td>");
	expect(html).not.toContain("<img");
	expect(html).toContain("&lt;img");
});

test("an object type icon colour cannot smuggle markup into the symbol svg", async () => {
	const modified = await call(bob, "/ontology-metadata/api/ontology/v2/modify", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			objectTypes: {
				airports: {
					type: "update",
					update: {
						rid: "ri.ontology.main.object-type.airports",
						objectType: {
							apiName: "airports",
							id: "airports",
							displayMetadata: {
								displayName: "Airports",
								icon: {
									type: "blueprint",
									blueprint: {
										locator: "airplane",
										color: '#fff"/><script>alert(1)</script><circle fill="#fff',
									},
								},
							},
						},
					},
				},
			},
		}),
	});
	expect(modified.status).toBe(200);
	const symbol = await call(
		bob,
		"/map-rendering-service/api/symbols/generic/object-type.airports?size=32",
	);
	expect(symbol.status).toBe(200);
	const svg = await symbol.text();
	expect(svg).not.toContain("<script>");
	expect(svg).toContain('fill="#4C90F0"');
});
