import { beforeAll, expect, test } from "bun:test";
import type { CurrentUser } from "../lib/current-user";
import { requestAs, twoTenants } from "./helpers/two-tenants";
import { claim } from "../lib/access";
import { resources } from "../lib/store";

const api = "/compass/api";
let owner: CurrentUser;
let outsider: CurrentUser;

beforeAll(async () => {
	({ owner, outsider } = await twoTenants());
});

const folder = () => {
	const rid = `ri.compass.main.folder.${crypto.randomUUID()}`;
	claim(rid, "compass-project", owner);
	const at = new Date().toISOString();
	resources.push({ rid, name: rid, type: "compass-project", parent: null, createdBy: owner.id, createdAt: at, updatedAt: at });
	return rid;
};

const statusOf = async (rid: string) =>
	(
		await requestAs(
			owner,
			"GET",
			`${api}/resources/${rid}?decoration=status`,
		)
	).body.status;

const graphqlStatus = async (rid: string) => {
	const { text } = await requestAs(owner, "POST", "/graphql-gateway/api/bulk", {
		requests: [
			{
				name: "GetResourceQuery",
				hash: "3aaea23f90262b0834aeffe6bd1240ccd9203affac4ad74523712faeee74843d",
				variables: { rid },
			},
		],
	});
	const line = text.split("\n").find((entry) => entry.startsWith("data:"));
	return JSON.parse(line?.slice(5) ?? "{}").data.resourceMetadata.statusInfo;
};

test("batch status promotes, deprecates and clears resources and refuses outsiders", async () => {
	const rid = folder();
	const replacement = folder();
	const put = (user: CurrentUser, request: object) =>
		requestAs(user, "PUT", `${api}/batch/resources/status`, {
			resourceStatusRequests: { [rid]: request },
		});

	expect((await put(owner, { type: "promoted", promoted: {} })).status).toBe(204);
	expect(await statusOf(rid)).toEqual({
		type: "promotedResourceStatus",
		promotedResourceStatus: {},
	});

	const deprecated = {
		alternativeResources: { [replacement]: { description: "use the new one" } },
		contact: { principalId: owner.id },
		deprecateBy: "2027-01-01T00:00:00.000Z",
		description: "replaced",
	};
	expect((await put(owner, { type: "deprecated", deprecated })).status).toBe(204);
	expect(await statusOf(rid)).toEqual({
		type: "deprecatedResourceStatus",
		deprecatedResourceStatus: deprecated,
	});
	expect(await graphqlStatus(rid)).toMatchObject({
		__typename: "DeprecatedResourceStatus",
		deprecateBy: deprecated.deprecateBy,
		description: "replaced",
		alternativeResources: [{ resource: { rid: replacement } }],
		contact: { id: owner.id },
	});

	expect((await put(outsider, { type: "noStatus", noStatus: {} })).status).toBe(404);
	expect((await statusOf(rid)).type).toBe("deprecatedResourceStatus");
	expect((await put(owner, { type: "noStatus", noStatus: {} })).status).toBe(204);
	expect(await statusOf(rid)).toBeNull();
	expect((await put(owner, { type: "unknown" })).status).toBe(400);
});
