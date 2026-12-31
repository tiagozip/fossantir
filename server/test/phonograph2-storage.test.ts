import { beforeAll, expect, test } from "bun:test";
import { migrate } from "../db";
import { registerExtraSeed } from "../lib/seed-extra";
import phonograph from "../services/phonograph2";

registerExtraSeed();

const base = "/phonograph2/api";
const rid = (type: string, key: string) =>
	`ri.phonograph2-objects.main.object.${type}.${key}`;
const customer = rid("customers", "1");
const order = rid("orders", "1");
const order6 = rid("orders", "6");

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = (await phonograph.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	})) as Response;
	expect(response.status).toBe(200);
	return response.json() as Promise<any>;
};

beforeAll(async () => {
	await migrate();
});

test("storage loads objects by rid, locator and partial selection", async () => {
	const one = await call("GET", `/storage/load/objects/${customer}`);
	expect(one.properties.name.string).toBe("Maya Okafor");
	const many = await call("POST", "/storage/load/objects", [customer, order]);
	expect(Object.keys(many).sort()).toEqual([customer, order].sort());
	const located = await call("POST", "/storage/load/objectsByLocator", {
		typeId: "customers",
		primaryKey: { customer_id: { type: "integer", integer: 2 } },
	});
	expect(located.properties.name.string).toBe("Jonas Reinholt");
	const another = await call("POST", "/storage/load/objectsByLocator", {
		typeId: "customers", primaryKey: { customer_id: 5 },
	});
	expect(another.properties.name.string).toBe("Hannah Lind");
	const byLocators = await call("POST", "/storage/load/objectsByLocators", [
		{ typeId: "customers", primaryKey: { customer_id: 3 } },
		{ typeId: "customers", primaryKey: { customer_id: 999 } },
	]);
	expect(Object.keys(byLocators)).toEqual([rid("customers", "3")]);
	const secondBatch = await call("POST", "/storage/load/objectsByLocators", [
		{ typeId: "customers", primaryKey: { customer_id: 5 } },
	]);
	expect(secondBatch[rid("customers", "5")].title).toBe("Hannah Lind");
	const partial = await call("POST", "/storage/load/partial/objects", {
		objectRids: [customer],
		propertyIds: ["email"],
	});
	expect(Object.keys(partial[customer].properties)).toEqual(["email"]);
	const otherPartial = await call("POST", "/storage/load/partial/objects", {
		objectRids: [order], propertyIds: ["status"],
	});
	expect(otherPartial[order].properties.status.string).toBe("delivered");
	const partialLocators = await call(
		"POST",
		"/storage/load/partial/objectsByLocators",
		{
			objectLocators: [{ typeId: "customers", primaryKey: { customer_id: 4 } }],
			propertyIds: ["country"],
		},
	);
	expect(partialLocators[rid("customers", "4")].properties.country.string).toBe(
		"BR",
	);
	const otherPartialLocator = await call("POST", "/storage/load/partial/objectsByLocators", {
		objectLocators: [{ typeId: "customers", primaryKey: { customer_id: 5 } }],
		propertyIds: ["country"],
	});
	expect(otherPartialLocator[rid("customers", "5")].properties.country.string).toBe("SE");
});

test("storage links come from link types and persisted link events", async () => {
	const page = await call(
		"GET",
		`/storage/load/objects/${customer}/relations/customer-orders/links?pageSize=1`,
	);
	expect(page.links).toEqual([
		{ relationId: "customer-orders", sourceObjectRid: customer, targetObjectRid: order },
	]);
	expect(page.nextPageToken).toBe("1");
	const bulk = await call("POST", "/storage/load/bulk/links", [
		{ relationId: "customer-orders", objectRid: customer },
	]);
	expect(bulk[0].links.map((l: any) => l.targetObjectRid).sort()).toEqual(
		[order, order6].sort(),
	);
	const locator = {
		relationId: "customer-orders",
		sourceObjectRid: rid("customers", "9"),
		targetObjectRid: order,
	};
	const absent = await call("POST", "/storage/load/links/presence", [locator]);
	expect(absent).toEqual([false]);
	const added = await call("POST", "/storage/edits/events/linkLocator", {
		linkLocator: locator,
		payload: { type: "linkAdded", linkAdded: {} },
	});
	expect(added.editLocator.id).toBeTruthy();
	expect(await call("POST", "/storage/load/links/presence", [locator])).toEqual([
		true,
	]);
	const scroll = await call("POST", "/storage/load/links/initialScroll", {
		relationId: "customer-orders",
		pageSize: 2,
	});
	expect(scroll.links).toHaveLength(2);
	const nextScroll = await call("POST", "/storage/load/links/nextScroll", {
		relationId: "customer-orders",
		scrollId: scroll.nextPageToken,
		pageSize: 100,
	});
	expect(nextScroll.links).toContainEqual(locator);
	const byRids = await call("POST", "/storage/load/links/objectRidsInitialScroll", {
		objectRids: [rid("customers", "9")],
		pageSize: 1,
	});
	expect(byRids.links.length).toBe(1);
	const byRidsNext = await call("POST", "/storage/load/links/objectRidsNextScroll", {
		objectRids: [rid("customers", "9")],
		scrollId: byRids.nextPageToken,
		pageSize: 10,
	});
	expect([...byRids.links, ...byRidsNext.links]).toContainEqual(locator);
	const byLocators = await call(
		"POST",
		"/storage/load/links/objectLocatorsInitialScroll",
		{ relationId: "customer-orders", objectLocators: [{ typeId: "customers", primaryKey: { customer_id: 1 } }], pageSize: 1 },
	);
	expect(byLocators.links[0].sourceObjectRid).toBe(customer);
	const byLocatorsNext = await call(
		"POST",
		"/storage/load/links/objectLocatorsNextScroll",
		{
			relationId: "customer-orders",
			objectLocators: [{ typeId: "customers", primaryKey: { customer_id: 1 } }],
			scrollId: byLocators.nextPageToken,
			pageSize: 10,
		},
	);
	expect(byLocatorsNext.links).toHaveLength(1);
	const linkHistory = await call("GET", "/storage/edits/events/linkTypes/customer-orders");
	expect(linkHistory.events[0].payload.type).toBe("linkAdded");
	await call("POST", "/storage/edits/bulk/events/linkLocator", [
		{ linkLocator: locator, payload: { type: "linkDeleted", linkDeleted: {} } },
	]);
	expect(await call("POST", "/storage/load/links/presence", [locator])).toEqual([
		false,
	]);
	const privileged = await call(
		"POST",
		"/storage/edits/bulk/events/objectOrLinkLocatorPrivileged",
		[{ linkLocator: locator, payload: { type: "linkAdded", linkAdded: {} } }],
	);
	expect(privileged[0].editLocator.id).toBeTruthy();
	expect(await call("POST", "/storage/load/links/presence", [locator])).toEqual([
		true,
	]);
});

test("object edit events change objects and are listed in event history", async () => {
	const key = String(Date.now());
	const created = await call("POST", "/storage/edits/events/objectLocator", {
		locator: { typeId: "customers", primaryKey: { customer_id: key } },
		request: {
			customMetadata: {},
			payload: { type: "objectAdded", objectAdded: { properties: { name: "Test Person", email: "t@example.com" } } },
		},
	});
	const target = rid("customers", key);
	expect(created.objectRid).toBe(target);
	expect((await call("GET", `/storage/load/objects/${target}`)).properties.name.string).toBe(
		"Test Person",
	);
	await call("POST", `/storage/edits/events/objects/${target}`, {
		customMetadata: {},
		payload: { type: "objectModified", objectModified: { properties: { name: "Renamed" } } },
	});
	expect((await call("GET", `/storage/load/objects/${target}`)).properties.name.string).toBe(
		"Renamed",
	);
	const bulk = await call("POST", "/storage/edits/bulk/events/objects", [
		{ objectRid: target, request: { payload: { type: "objectModified", objectModified: { properties: { segment: "smb" } } } } },
	]);
	expect(bulk).toHaveLength(1);
	const located = await call("POST", "/storage/edits/bulk/events/objectLocators", [
		{
			locator: { typeId: "customers", primaryKey: { customer_id: key } },
			request: { payload: { type: "objectModified", objectModified: { properties: { country: "NZ" } } } },
		},
	]);
	expect(located[0].objectRid).toBe(target);
	const latest = await call("GET", `/storage/load/objects/${target}`);
	expect(latest.properties.segment.string).toBe("smb");
	expect(latest.properties.country.string).toBe("NZ");
	const events = await call("GET", `/storage/edits/events/objects/${target}?pageSize=2`);
	expect(events.events.map((e: any) => e.payload.type)).toEqual([
		"objectModified",
		"objectModified",
	]);
	expect(events.nextPageToken).toBe("2");
	const reverse = await call("GET", `/storage/edits/reverseEvents/objects/${target}`);
	expect(reverse.events[0].payload.type).toBe("objectAdded");
	const typeEvents = await call("GET", "/storage/edits/events/objecttypes/customers?pageSize=100");
	expect(typeEvents.events.some((e: any) => e.objectRid === target)).toBe(true);
	const reverseType = await call("GET", "/storage/edits/reverseEvents/objecttypes/customers?pageSize=1000");
	expect(reverseType.events.at(-1).objectRid).toBe(target);
	const payloads = await call("POST", "/storage/edits/events/getEditPayloadsByEditLocators", [
		created.editLocator,
	]);
	expect(payloads[created.editLocator.id].type).toBe("objectAdded");
	await call("POST", `/storage/edits/events/objects/${target}`, {
		payload: { type: "objectDeleted", objectDeleted: {} },
	});
	expect(
		Object.keys(await call("POST", "/storage/load/objects", [target])),
	).toEqual([]);
});
