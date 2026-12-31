import { expect, test } from "bun:test";
import { type CurrentUser, fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";

const folder = (name: string) => {
	const rid = `ri.compass.main.folder.${name}-${crypto.randomUUID()}`;
	const now = new Date().toISOString();
	resources.push({ rid, name, type: "compass-folder", parent: null, createdBy: fallbackUser.id, createdAt: now, updatedAt: now });
	return rid;
};
import { dispatch, loadServices } from "../router";

await loadServices();

const attacker: CurrentUser = {
	id: crypto.randomUUID(),
	username: "share-attacker",
	displayName: "Attacker",
	email: "attacker@example.com",
	isAdmin: false,
};

const call = async (user: CurrentUser, method: string, path: string, data?: unknown) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const result = await userContext.run(user, () => dispatch(req, url, url.pathname));
	return { status: result?.status ?? 0, json: await result?.json().catch(() => undefined) };
};

test("another user cannot disable or rewrite someone else's share link", async () => {
	const owner = { ...fallbackUser, id: crypto.randomUUID(), username: "share-owner" };
	const resourceRid = folder("share-owned");
	const forwardingPath = `/workspace/compass/view/${resourceRid}`;

	const created = await call(owner, "POST", `/shares/api/shares/links/${resourceRid}`, {
		enabled: true,
		forwardingPath,
		grants: ["compass:view"],
	});
	expect(created.status).toBe(200);
	const linkId = created.json.linkId;

	const tampered = await call(attacker, "PUT", `/shares/api/shares/links/${linkId}`, {
		enabled: true,
		forwardingPath: "https://evil.example/phish",
		grants: ["compass:manage"],
	});
	expect(tampered.status).toBe(403);

	const still = await call(owner, "GET", `/shares/api/shares/links/${linkId}`);
	expect(still.json.compassShareLink.forwardingPath).toBe(forwardingPath);
	expect(still.json.compassShareLink.grants).toEqual(["compass:view"]);
});

test("a share link cannot forward to another origin", async () => {
	const owner = { ...fallbackUser, id: crypto.randomUUID(), username: "share-redirector" };
	const resource = { rid: folder("share-forward") };
	for (const forwardingPath of ["https://evil.example/phish", "//evil.example/phish", "/\\evil.example", "javascript:alert(1)"]) {
		const created = await call(owner, "POST", `/shares/api/shares/links/${resource.rid}`, { forwardingPath });
		expect(created.status).toBe(400);
	}
});

test("listing share links hides links to resources the caller cannot read", async () => {
	const owner = { ...fallbackUser, id: crypto.randomUUID(), username: "share-lister" };
	const resource = { rid: folder("share-listed") };
	const created = await call(owner, "POST", `/shares/api/shares/links/${resource.rid}`, {
		forwardingPath: `/workspace/compass/view/${resource.rid}`,
	});
	expect(created.status).toBe(200);
	const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	try {
		const listed = await call(attacker, "GET", "/shares/api/shares/links");
		expect(listed.status).toBe(200);
		expect(listed.json.values.some((l: { linkId: string }) => l.linkId === created.json.linkId)).toBe(false);
		const own = await call(owner, "GET", "/shares/api/shares/links");
		expect(own.json.values.some((l: { linkId: string }) => l.linkId === created.json.linkId)).toBe(true);
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
		else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
	}
});
