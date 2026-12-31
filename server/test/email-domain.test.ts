import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();

const base = "/email-service/api";
const call = async (method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await dispatch(new Request(url, { method, body: data === undefined ? undefined : JSON.stringify(data) }), url, url.pathname);
	expect(response).toBeDefined();
	return response as Response;
};

test("custom sender domains persist per enrollment and bulk lookup reflects removal", async () => {
	const rid = `ri.multipass.main.enrollment.${crypto.randomUUID()}`;
	const other = `${rid}-other`;
	const path = `/domain/by-enrollment/${rid}`;
	expect((await (await call("GET", path)).json()).domain).toBeNull();
	const invalid = await call("PUT", path, { domain: "localhost" });
	expect(invalid.status).toBe(400);
	expect((await invalid.json()).errorName).toBe("CustomSenderDomainInvalid");
	const put = await call("PUT", path, { domain: "Example.COM" });
	expect(put.status).toBe(200);
	expect((await put.json()).domain).toMatchObject({ domain: "example.com", status: "PENDING_VERIFICATION", dnsRecords: [] });
	await call("PUT", `/domain/by-enrollment/${other}`, { domain: "different.example.org" });
	expect((await (await call("GET", path)).json()).domain.domain).toBe("example.com");
	await userContext.run({ ...fallbackUser, id: `non-admin-${crypto.randomUUID()}`, isAdmin: false }, async () => {
		expect((await call("PUT", path, { domain: "blocked.example.com" })).status).toBe(403);
		expect((await call("DELETE", path)).status).toBe(403);
	});
	expect(await kvGet("email-service:domains", rid)).toMatchObject({ domain: "example.com" });
	const batch = await (await call("POST", "/domain/by-enrollments", { enrollmentRids: [rid, other, rid] })).json();
	expect(batch[rid].domain).toBe("example.com");
	expect(batch[other].domain).toBe("different.example.org");
	const missing = `${rid}-missing`;
	expect(await (await call("POST", "/domain/by-enrollments", [rid, missing])).json()).toEqual({
		[rid]: batch[rid],
		[missing]: null,
	});
	expect((await call("DELETE", path)).status).toBe(204);
	expect(await kvGet("email-service:domains", rid)).toBeUndefined();
	expect((await (await call("GET", path)).json()).domain).toBeNull();
	expect((await (await call("POST", "/domain/by-enrollments", [rid, other])).json())[other].domain).toBe("different.example.org");
	await call("DELETE", `/domain/by-enrollment/${other}`);
});
