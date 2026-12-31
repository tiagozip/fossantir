import { beforeAll, expect, test } from "bun:test";
import { currentUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { loadServices } from "../router";
import { call } from "./sec-svc-21-helpers";

beforeAll(loadServices);

const base = "/aip-assist/api/walkthroughs";
const definition = { name: { en: "Taken over" }, description: { en: "Replaced" }, linkedAssets: [], settings: { defaultLocale: "en", published: false }, steps: [] };

test("updating a walkthrough never touches or creates anything else", async () => {
	const admin = currentUser();
	const rid = `ri.foundry.main.dataset.${crypto.randomUUID()}`;
	const time = new Date().toISOString();
	resources.push({ rid, name: "Orders", type: "dataset", parent: null, createdBy: admin.id, createdAt: time, updatedAt: time });
	expect((await call(admin, "PUT", `${base}/${rid}`, { definition })).status).toBe(404);
	expect(resources.find((item) => item.rid === rid)?.name).toBe("Orders");
	const missing = `ri.aip-assist.main.walkthrough.${crypto.randomUUID()}`;
	expect((await call(admin, "PUT", `${base}/${missing}`, { definition })).status).toBe(404);
	expect((await call(admin, "GET", `${base}/${missing}`)).status).toBe(404);
	resources.splice(resources.findIndex((item) => item.rid === rid), 1);
});

test("an update without a definition is refused and keeps the stored one", async () => {
	const admin = currentUser();
	const parentRid = resources.find((item) => item.type === "compass-project")?.rid;
	const { rid } = await (await call(admin, "POST", base, { definition, resource: { name: "Taken over", parentRid } })).json();
	expect((await call(admin, "PUT", `${base}/${rid}`, {})).status).toBe(400);
	expect((await (await call(admin, "GET", `${base}/${rid}`)).json()).name.en).toBe("Taken over");
	expect((await call(admin, "PUT", `${base}/${rid}`, { definition: { ...definition, name: { en: "Second" } } })).status).toBe(200);
	expect((await (await call(admin, "GET", `${base}/${rid}`)).json()).name.en).toBe("Second");
	resources.splice(resources.findIndex((item) => item.rid === rid), 1);
});
