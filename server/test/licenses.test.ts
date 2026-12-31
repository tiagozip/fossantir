import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path.startsWith("/foundry-container-service/api/") ? path : `/foundry-container-service/api${path}`}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	}), url, url.pathname);
	expect(response).toBeDefined();
	return { status: response?.status, data: response?.status === 204 ? null : await response?.json() };
};

test("licenses persist CRUD, organization access and distinct usage", async () => {
	const organizationRid = `ri.multipass.main.organization.${crypto.randomUUID()}`;
	const org = `?organizationRid=${organizationRid}`;
	const name = `License ${crypto.randomUUID()}`;
	const created = await call("POST", `/foundry-container-service/api/licenses?organizationRid=${organizationRid}`,  { name, description: "Version one", parameters: { rstudioLicenseParameters: { maxYearlyUsers: 3 } } });
	expect(created.status).toBe(200);
	const rid = created.data.license.rid;
	expect(created.data.license.organizationRid).toBe(organizationRid);
	const listed = await call("GET", `/foundry-container-service/api/licenses?organizationRid=${organizationRid}&limit=1`);
	expect(listed.status).toBe(200);
	expect(listed.data.licenses[0].rid).toBe(rid);
	const fetched = await call("GET", `/licenses/${rid}${org}`);
	expect(fetched.data.name).toBe(name);
	const changed = await call("PUT", `/licenses/${rid}`, { description: "Version two" });
	expect(changed.data.description).toBe("Version two");
	expect((await call("GET", `/licenses/${rid}${org}`)).data.description).toBe("Version two");
	const otherOrg = `ri.multipass.main.organization.${crypto.randomUUID()}`;
	expect((await call("GET", `/licenses?organizationRid=${otherOrg}`)).data.licenses).toEqual([]);
	expect((await call("GET", `/licenses/${rid}/usage${org}`)).data.rstudio.users).toEqual([]);
	const usage = await call("POST", `/licenses/${rid}/usage`, { rstudio: { users: ["user-one", "user-two", "user-one"] } });
	expect(usage.data.rstudio.users).toEqual(["user-one", "user-two"]);
	expect((await call("GET", `/licenses/${rid}/usage${org}`)).data.rstudio.users).toEqual(["user-one", "user-two"]);
	const access = await call("PUT", `/licenses/${rid}/access${org}`, { accessLevel: { type: "allowedForGroups", allowedForGroups: ["group-one"] } });
	expect(access.data.organizationAccessLevels[organizationRid].allowedForGroups).toEqual(["group-one"]);
	const shared = await call("PUT", `/licenses/${rid}/access?organizationRid=${otherOrg}`, { accessLevel: { type: "allowedForOrg", allowedForOrg: {} } });
	expect(shared.status).toBe(200);
	expect((await call("GET", `/licenses?organizationRid=${otherOrg}`)).data.licenses.map((license: { rid: string }) => license.rid)).toEqual([rid]);
	const stored = await kvGet<Record<string, { description: string }>>("licenses", "state");
	expect(stored?.[rid].description).toBe("Version two");
	expect((await call("DELETE", `/licenses/${rid}`)).status).toBe(204);
	expect((await call("GET", `/licenses/${rid}`)).status).toBe(404);
});

test("concurrent license mutations retain all independently created records", async () => {
	const org = `ri.multipass.main.organization.${crypto.randomUUID()}`;
	const created = await Promise.all(Array.from({ length: 5 }, (_, index) =>
		call("POST", `/licenses?organizationRid=${org}`, { name: `Seat ${index}` }),
	));
	expect(created.map((item) => item.status)).toEqual([200, 200, 200, 200, 200]);
	const ids = created.map((item) => item.data.license.rid).sort();
	const listed = await call("GET", `/licenses?organizationRid=${org}`);
	expect(listed.data.licenses.map((item: { rid: string }) => item.rid).sort()).toEqual(ids);
	await Promise.all(ids.map((rid: string) => call("DELETE", `/licenses/${rid}`)));
	expect((await call("GET", `/licenses?organizationRid=${org}`)).data.licenses).toEqual([]);
});
