import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import { me, resources } from "../lib/store";
import { dispatch, loadServices } from "../router";

await migrate();
await loadServices();
const { default: shareLinkService, shareLinkApp } = await import(
	"../services/share-link-service"
);

const call = async (
	method: string,
	path: string,
	payload: unknown = {},
): Promise<Response> => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(payload),
	});
	const res = await dispatch(req, url, url.pathname);
	if (!res) throw new Error(`Unhandled ${method} ${path}`);
	return res;
};

test("creates, persists, updates, lists and redirects share links", async () => {
	expect(shareLinkService).toBeDefined();
	expect(shareLinkApp).toBeDefined();
	const resource = resources[0];
	expect(resource).toBeDefined();
	const resourceRid = resource.rid;
	const forwardingPath = `/workspace/compass/view/${resourceRid}`;

	const beforeHas = await (
		await call("POST", `/shares/api/shares/links/hasShareLink/${resourceRid}`)
	).json();
	expect(beforeHas).toBeNull();

	const invalidCreate = await call(
		"POST",
		`/shares/api/shares/links/${resourceRid}`,
		{},
	);
	expect(invalidCreate.status).toBe(400);

	const createdRes = await call(
		"POST",
		`/shares/api/shares/links/${resourceRid}`,
		{
			enabled: true,
			forwardingPath,
			grants: ["compass:view"],
		},
	);
	expect(createdRes.status).toBe(200);
	const created = await createdRes.json();
	expect(created.linkId).toBeString();
	expect(created.rid).toBe(`ri.shares.main.link.${created.linkId}`);
	expect(created.createdBy).toBe(me.id);
	expect(created.url).toBe(`http://localhost/shares/links/${created.linkId}`);
	expect(created.compassShareLink).toEqual({
		enabled: true,
		forwardingPath,
		grants: ["compass:view"],
		owner: me.id,
		resource: resourceRid,
	});

	const persisted = await kvGet<any[]>("share-link-service", "links");
	expect(Array.isArray(persisted)).toBe(true);
	expect(
		persisted?.some((entry) => entry.linkId === created.linkId),
	).toBe(true);

	const afterHas = await (
		await call("POST", `/shares/api/shares/links/hasShareLink/${resourceRid}`)
	).json();
	expect(afterHas?.linkId).toBe(created.linkId);

	const listAll = await (
		await call("GET", `/shares/api/shares/links?resource=${resourceRid}`)
	).json();
	expect(listAll.values).toHaveLength(1);
	expect(listAll.values[0].linkId).toBe(created.linkId);

	const getEnabled = await call(
		"GET",
		`/shares/api/shares/links/${created.linkId}`,
	);
	expect(getEnabled.status).toBe(200);

	const appRedirect = await call("GET", `/shares/links/${created.linkId}`);
	expect(appRedirect.status).toBe(302);
	expect(appRedirect.headers.get("location")).toBe(
		`http://localhost${forwardingPath}`,
	);

	const disabledRes = await call(
		"PUT",
		`/shares/api/shares/links/${created.linkId}`,
		{
			enabled: false,
			forwardingPath: `${forwardingPath}?tab=details`,
			grants: ["compass:view", "compass:discover"],
			owner: me.id,
		},
	);
	expect(disabledRes.status).toBe(200);
	const disabled = await disabledRes.json();
	expect(disabled.compassShareLink.enabled).toBe(false);
	expect(disabled.compassShareLink.grants).toEqual([
		"compass:view",
		"compass:discover",
	]);

	const persistedAfterUpdate = await kvGet<any[]>(
		"share-link-service",
		"links",
	);
	const stored = persistedAfterUpdate?.find(
		(entry) => entry.linkId === created.linkId,
	);
	expect(stored?.compassShareLink.enabled).toBe(false);
	expect(stored?.compassShareLink.forwardingPath).toBe(
		`${forwardingPath}?tab=details`,
	);

	const getDisabled = await call(
		"GET",
		`/shares/api/shares/links/${created.linkId}`,
	);
	expect(getDisabled.status).toBe(403);
	expect((await getDisabled.json()).errorName).toBe("ShareLink:LinkDisabled");

	const appDisabled = await call("GET", `/shares/links/${created.linkId}`);
	expect(appDisabled.status).toBe(403);
	expect((await appDisabled.json()).errorName).toBe("ShareLink:LinkDisabled");

	const appMissing = await call("GET", "/shares/links/missing-link-id");
	expect(appMissing.status).toBe(404);
	expect((await appMissing.json()).errorName).toBe("ShareLink:LinkNotFound");
});
