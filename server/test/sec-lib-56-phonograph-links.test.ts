import { expect, test } from "bun:test";
import { migrate } from "../db";
import { createUser } from "../lib/accounts";
import { userContext } from "../lib/current-user";
import { compassExtras } from "../services/compass-extras";
import phonograph2 from "../services/phonograph2";
import { objectTypes } from "../services/phonograph2-objects";

await migrate();

const call = async (method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/phonograph2/api${path}`);
	const response = await phonograph2.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => data,
	});
	if (!response) throw new Error(`no response for ${path}`);
	return response.json() as Promise<any>;
};

test("object storage link listings hide links on object types the caller cannot view", async () => {
	const suffix = crypto.randomUUID().slice(0, 8);
	const stranger = await createUser({ username: `links-stranger-${suffix}`, isAdmin: false });
	const asStranger = <T>(fn: () => Promise<T>) =>
		userContext.run({ id: stranger.id, username: stranger.username, displayName: stranger.displayName, email: stranger.email, isAdmin: false }, fn);

	const owner = await createUser({ username: `links-owner-${suffix}`, isAdmin: false });
	const grant = (principal: { type: string; id: string }) => Promise.all(objectTypes().map(async (type) => {
		const rolesUrl = new URL(`http://localhost/compass/api/roles/v2/${encodeURIComponent(type.datasetRid)}`);
		await compassExtras.handle({
			req: new Request(rolesUrl, { method: "POST" }),
			url: rolesUrl,
			path: rolesUrl.pathname,
			method: "POST",
			body: async () => ({
				grantPatches: [{ patchOperation: "ADD", roleGrant: { role: "compass:view", principal } }],
			}),
		});
	}));
	await grant({ type: "USER", id: owner.id });

	const adminLinks = await call("POST", "/storage/load/links", { pageSize: 1000 });
	expect(adminLinks.links.length).toBeGreaterThan(0);
	const sample = adminLinks.links[0];

	const ownerLinks = await userContext.run(
		{ id: owner.id, username: owner.username, displayName: owner.displayName, email: owner.email, isAdmin: false },
		() => call("POST", "/storage/load/links", { pageSize: 1000 }),
	);
	expect(ownerLinks.links.length).toBe(adminLinks.links.length);

	const strangerLinks = await asStranger(() => call("POST", "/storage/load/links", { pageSize: 1000 }));
	expect(strangerLinks.links).toEqual([]);

	const bulk = await asStranger(() => call("POST", "/storage/load/bulk/links", [{ relationId: sample.relationId }]));
	expect(bulk[0].links).toEqual([]);

	const presence = await asStranger(() => call("POST", "/storage/load/links/presence", [sample]));
	expect(presence).toEqual([false]);

	const perObject = await asStranger(() =>
		call("GET", `/storage/load/objects/${encodeURIComponent(sample.sourceObjectRid)}/relations/${encodeURIComponent(sample.relationId)}/links`),
	);
	expect(perObject.links).toEqual([]);
	await grant({ type: "EVERYONE", id: "" });
});
