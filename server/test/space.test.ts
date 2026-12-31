import { expect, test } from "bun:test";
import service from "../services/space";

const call = async (method: string, suffix: string, data?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${suffix}`);
	const res = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => data });
	if (!res) throw new Error(`Unhandled ${suffix}`);
	expect(res.status).toBe(200);
	return res.json();
};

test("space operations share organization, domain, and marking state", async () => {
	const owningOrganizationRid = `ri.multipass.main.organization.${crypto.randomUUID()}`;
	const domain = `${crypto.randomUUID()}.test`;
	const space = await call("POST", "/space/create", { name: "Test space", owningOrganizationRid, domains: [domain, "localhost"], managementOverridesEnabled: true });
	const id = `/space/id/${space.spaceId}`;
	expect((await call("GET", id)).name).toBe("Test space");
	expect((await call("GET", `/space/rid/${space.rid}`)).spaceId).toBe(space.spaceId);
	expect(await call("GET", `/space/id/${space.spaceId}/domain`)).toBe(domain);
	expect(await call("GET", `/space/id/${space.spaceId}/domains`)).toEqual([domain, "localhost"]);
	expect(await call("GET", `/space/id/${space.spaceId}/management-overrides-enabled`)).toBe(true);
	expect((await call("POST", "/space/privileged-space", { domain })).rid).toBe(space.rid);
	expect((await call("POST", "/space/single-owned-by-organization", { owningOrganizationRid })).rid).toBe(space.rid);
	const batch = await call("POST", "/space/batch-single-owned-by-organization", { owningOrganizationRids: [owningOrganizationRid, "nonexistent"] });
	expect(Object.keys(batch)).toEqual([owningOrganizationRid]);
	expect(batch[owningOrganizationRid].rid).toBe(space.rid);
	const publicSpace = await call("GET", "/space/public-space");
	expect(publicSpace.isPublic).toBe(true);
	const all = await call("GET", "/space/all");
	expect(all.spaces).toContainEqual(space);
	expect(all.spaces).toContainEqual(publicSpace);
	const privateSpaces = await call("GET", "/space/all-non-public");
	expect(privateSpaces.spaces).toContainEqual(space);
	expect(privateSpaces.spaces).not.toContainEqual(publicSpace);
	await call("PUT", `/space/id/${space.spaceId}/markings`, { markings: [domain, domain] });
	expect((await call("GET", id)).markings).toEqual([domain]);
	await call("POST", "/space/legacy-space/markings");
	expect((await call("GET", "/space/legacy-space")).markings).toContain(domain);
	await call("PUT", `/space/id/${space.spaceId}/removeMarkings`);
	expect((await call("GET", id)).markings).toEqual([]);
	await call("PUT", "/space/legacy-space/hidden?value=true");
	expect((await call("GET", "/space/legacy-space")).isHidden).toBe(true);
	await call("PUT", "/space/legacy-space/hidden?value=false");
	await call("PUT", `/space/organization/${owningOrganizationRid}/register-for-deletion`);
	expect((await call("GET", id)).registeredForDeletion).toBe(true);
	await call("PUT", `/space/organization/${owningOrganizationRid}/unregister-for-deletion`);
	expect((await call("GET", id)).registeredForDeletion).toBe(false);
});
