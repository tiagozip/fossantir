import { afterAll, beforeAll, expect, test } from "bun:test";
import { AccessDeniedError, checkRequest, createOrganization, deleteOrganization, setOrganizationMembers } from "../lib/access";
import { type CurrentUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { accessFixture } from "./access-fixture";

const fixture = await accessFixture("body-access");
const { owner, other, project, suffix } = fixture;
const mine = createOrganization(`mine-${suffix}`).rid;
const theirs = createOrganization(`theirs-${suffix}`).rid;
setOrganizationMembers(mine, [owner.id]);
setOrganizationMembers(theirs, [other.id]);
const target = project("target", owner);

beforeAll(loadServices);
afterAll(() => {
	deleteOrganization(mine);
	deleteOrganization(theirs);
	fixture.cleanup();
});

const path = "/marketplace/api/block-set-installation/install";
const padding = "x".repeat(1_100_000);
const variants: [string, string, Record<string, unknown>][] = [
	["json", "application/json", {}],
	["mislabelled as an image", "image/png", {}],
	["mislabelled as an octet stream", "application/octet-stream", {}],
	["over a megabyte", "application/json", { padding }],
];

const send = async (user: CurrentUser, type: string, payload: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const request = new Request(url, { method: "POST", headers: { "content-type": type }, body: JSON.stringify(payload) });
	return userContext.run(user, () => dispatch(request, url, url.pathname));
};

for (const [label, type, extra] of variants)
	test(`installing into another organization's namespace is refused: ${label}`, async () => {
		const before = resources.length;
		const response = await send(other, type, {
			...extra,
			createProjects: { one: { projectName: `taken-${suffix}`, namespaceRid: target } },
			createNewInstallations: {},
		});
		expect([403, 404]).toContain(response?.status as number);
		expect(resources.length).toBe(before);
	});

test("a caller with access can still send a body with any content type", async () => {
	for (const [, type, extra] of variants) {
		const response = await send(owner, type, { ...extra, createProjects: { one: { namespaceRid: target } }, createNewInstallations: {} });
		expect(response?.status).toBe(200);
	}
});

test("an upload that is never parsed is not refused for the identifiers inside it", async () => {
	const url = new URL("http://localhost/uploads/file");
	const content = JSON.stringify({ rid: target });
	const request = () => new Request(url, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: content });
	await userContext.run(other, async () => {
		const upload = request();
		expect((await checkRequest(upload, url, url.pathname)).refused).toBeUndefined();
		expect(Buffer.from(await upload.arrayBuffer()).toString()).toBe(content);
		const parsed = request();
		await checkRequest(parsed, url, url.pathname);
		await expect(parsed.json()).rejects.toBeInstanceOf(AccessDeniedError);
	});
});

test("a body too large to check is refused", async () => {
	const url = new URL("http://localhost/uploads/file");
	const refusedStatus = async (type: string, content: string) => {
		const request = new Request(url, { method: "POST", headers: { "content-type": type }, body: content });
		return userContext.run(other, async () => (await checkRequest(request, url, url.pathname)).refused?.status);
	};
	expect(await refusedStatus("application/json", JSON.stringify({ padding: "x".repeat(16_100_000) }))).toBe(413);
	expect(await refusedStatus("image/png", "x".repeat(16_100_000))).toBeUndefined();
	const crowded = JSON.stringify(Array.from({ length: 20_001 }, (_, i) => `ri.foundry.main.dataset.${i}`));
	expect(await refusedStatus("application/json", crowded)).toBe(413);
	const request = new Request(url, { method: "POST", headers: { "content-type": "image/png" }, body: crowded });
	await userContext.run(other, async () => {
		await checkRequest(request, url, url.pathname);
		await expect(request.json()).rejects.toBeInstanceOf(AccessDeniedError);
	});
});
