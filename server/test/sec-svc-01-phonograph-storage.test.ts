import { afterAll, beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { createUser } from "../lib/accounts";
import { state } from "../lib/compass-state";
import { type CurrentUser, userContext } from "../lib/current-user";
import { registerExtraSeed } from "../lib/seed-extra";
import { dispatch, loadServices } from "../router";
import { objectTypes } from "../services/phonograph2-objects";

registerExtraSeed();

let stranger: CurrentUser;
let datasetRid: string;

const call = async (user: CurrentUser | undefined, method: string, path: string, data?: unknown) => {
	const url = new URL(`http://localhost/phonograph2/api${path}`);
	const req = new Request(url, {
		method,
		headers: data === undefined ? {} : { "content-type": "application/json" },
		body: data === undefined ? undefined : JSON.stringify(data),
	});
	const run = async () => (await dispatch(req, url, url.pathname)) as Response;
	return user ? userContext.run(user, run) : run();
};

beforeAll(async () => {
	await migrate();
	await loadServices();
	const type = objectTypes().find((t) => t.id === "customers");
	if (!type) throw new Error("customers object type is not seeded");
	datasetRid = type.datasetRid;
	const s = await createUser({ username: `pg-stranger-${crypto.randomUUID().slice(0, 8)}`, isAdmin: false });
	stranger = { id: s.id, username: s.username, displayName: s.username, email: "", isAdmin: false };
	const owner = await createUser({ username: `pg-owner-${crypto.randomUUID().slice(0, 8)}`, isAdmin: false });
	state.roleGrants[datasetRid] = [{ role: "compass:manage", principal: { type: "USER", id: owner.id } }];
});

afterAll(() => {
	delete state.roleGrants[datasetRid];
});

test("a user without access to the backing dataset cannot edit objects by locator", async () => {
	const pk = `sec-${crypto.randomUUID().slice(0, 8)}`;
	const event = {
		locator: { typeId: "customers", primaryKey: { customer_id: pk } },
		payload: { type: "objectAdded", objectAdded: { properties: { customer_id: pk, name: "planted" } } },
	};
	const response = await call(stranger, "POST", "/storage/edits/events/objectLocator", event);
	expect(response.status).toBe(403);
	const bulk = await call(stranger, "POST", "/storage/edits/bulk/events/objectLocators", { events: [event] });
	expect(bulk.status).toBe(403);
	const rid = `ri.phonograph2-objects.main.object.customers.${pk}`;
	const history = await call(undefined, "GET", `/storage/edits/events/objects/${rid}`);
	expect((await history.json()).events).toEqual([]);
});

test("a user without access cannot read the edit history of an object type", async () => {
	const pk = `sec-${crypto.randomUUID().slice(0, 8)}`;
	const written = await call(undefined, "POST", "/storage/edits/events/objectLocator", {
		locator: { typeId: "customers", primaryKey: { customer_id: pk } },
		payload: { type: "objectModified", objectModified: { properties: { name: "private-history" } } },
	});
	expect(written.status).toBe(200);
	const { editLocator } = await written.json();
	for (const path of ["/storage/edits/events/objecttypes/customers", "/storage/edits/events", "/storage/edits/reverseEvents"]) {
		const response = await call(stranger, "GET", path);
		expect(await response.text()).not.toContain("private-history");
	}
	const payloads = await call(stranger, "POST", "/storage/edits/events/getEditPayloadsByEditLocators", { editLocators: [editLocator] });
	expect(await payloads.text()).not.toContain("private-history");
	const own = await call(undefined, "GET", "/storage/edits/events/objecttypes/customers");
	expect(await own.text()).toContain("private-history");
});
