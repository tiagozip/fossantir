import { beforeAll, expect, test } from "bun:test";
import { registerExtraSeed } from "../lib/seed-extra";
import { loadServices } from "../router";
import { as, call } from "./sec-svc-21-helpers";

registerExtraSeed();
beforeAll(loadServices);

test("link scrolls for objects that do not resolve return no links", async () => {
	const admin = as(`links-${crypto.randomUUID()}`, true);
	const base = "/phonograph2/api/storage/load/links";
	const links = async (path: string, request: object) => {
		const response = await call(admin, "POST", `${base}/${path}`, request);
		expect(response.status).toBe(200);
		return (await response.json()).links;
	};
	const known = "ri.phonograph2-objects.main.object.customers.1";
	expect((await links("objectRidsInitialScroll", { objectRids: [known] })).length).toBeGreaterThan(0);
	expect(await links("objectRidsInitialScroll", { objectRids: [] })).toEqual([]);
	expect(await links("objectLocatorsInitialScroll", { objectLocators: [{ typeId: "missing-type", primaryKey: { id: 1 } }] })).toEqual([]);
	expect((await links("initialScroll", {})).length).toBeGreaterThan(0);
});
