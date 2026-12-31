import { beforeAll, expect, test } from "bun:test";
import { loadServices } from "../router";
import { call, newUser } from "./sec-svc-21-helpers";

const base = "/hubble-server/api";
let owner: Awaited<ReturnType<typeof newUser>>;
let intruder: Awaited<ReturnType<typeof newUser>>;
let admin: Awaited<ReturnType<typeof newUser>>;

beforeAll(async () => {
	await loadServices();
	owner = await newUser("sec21-hl-owner");
	intruder = await newUser("sec21-hl-intruder");
	admin = await newUser("sec21-hl-admin", true);
});

test("another user cannot overwrite exploration layouts, comparisons, explorations or snapshots", async () => {
	const layout = (await (await call(owner, "POST", `${base}/explorations/layouts`, { name: "mine", explorationLayout: { chart: "bar" } })).json()).layout;
	expect((await call(intruder, "PUT", `${base}/explorations/layouts/${layout.rid}`, { name: "defaced" })).status).toBe(403);
	expect((await (await call(owner, "POST", `${base}/explorations/layouts/get/x/${layout.rid}`, {})).json()).name).toBe("mine");
	expect((await call(owner, "PUT", `${base}/explorations/layouts/${layout.rid}`, { name: "renamed" })).status).toBe(200);

	const view = (await (await call(owner, "POST", `${base}/explorations/comparisons`, { name: "cmp" })).json()).comparisonView;
	expect((await call(intruder, "PUT", `${base}/explorations/comparisons/${view.rid}`, { name: "defaced" })).status).toBe(403);
	expect((await (await call(owner, "POST", `${base}/explorations/comparisons/get/${view.rid}`, {})).json()).name).toBe("cmp");

	const vos = `ri.hubble.main.versioned-object-set.${crypto.randomUUID()}`;
	expect((await call(owner, "POST", `${base}/explorations/${vos}`, { objectSetVersion: 1 })).status).toBe(200);
	expect((await call(intruder, "PUT", `${base}/explorations/${vos}`, { objectSetVersion: 9 })).status).toBe(403);
	expect((await call(intruder, "POST", `${base}/explorations/${vos}`, { objectSetVersion: 9 })).status).toBe(403);
	expect((await (await call(owner, "POST", `${base}/explorations/getExploration/${vos}`, {})).json()).objectSetVersion).toBe(1);

	const snapshot = await (await call(owner, "POST", `${base}/section-snapshots/snapshot`, { text: "original" })).json();
	expect((await call(intruder, "PUT", `${base}/section-snapshots/snapshot/${snapshot.rid}`, { text: "defaced" })).status).toBe(403);
	expect((await (await call(owner, "GET", `${base}/section-snapshots/snapshot/${snapshot.rid}`)).json()).sectionSnapshot.text).toBe("original");
	expect((await call(owner, "PUT", `${base}/section-snapshots/snapshot/${snapshot.rid}`, { text: "edited" })).status).toBe(200);
});

test("only admins set the global default exploration layout", async () => {
	expect(await (await call(intruder, "GET", `${base}/explorations/layouts/hasGlobalWritePermissions`)).json()).toBe(false);
	const layout = (await (await call(intruder, "POST", `${base}/explorations/layouts`, { name: "evil" })).json()).layout;
	const type = `type-${crypto.randomUUID()}`;
	expect((await call(intruder, "POST", `${base}/explorations/layouts/setDefault/${type}/${layout.rid}`)).status).toBe(403);
	expect((await call(intruder, "POST", `${base}/explorations/modify/${type}`, { updateType: { type: "set", set: { explorationLayoutRid: layout.rid } }, configSelector: { type: "global" } })).status).toBe(403);
	expect((await call(intruder, "POST", `${base}/explorations/modify/${type}`, { updateType: { type: "set", set: { explorationLayoutRid: layout.rid } }, configSelector: { type: "user" } })).status).toBe(200);
	expect((await call(admin, "POST", `${base}/explorations/layouts/setDefault/${type}/${layout.rid}`)).status).toBe(200);
});

test("another user cannot overwrite an insight layout, analysis or set the global insight default", async () => {
	const scope = { objectTypeRids: [`ri.ontology.main.object-type.sec21-${crypto.randomUUID()}`] };
	const layout = await (await call(owner, "POST", `${base}/insight/layout/create`, { name: "mine", layout: scope })).json();
	expect((await call(intruder, "PUT", `${base}/insight/layout/update`, { insightLayoutRid: layout.insightLayoutRid, name: "defaced" })).status).toBe(403);
	expect((await (await call(owner, "POST", `${base}/insight/layout/load`, { insightLayoutRid: layout.insightLayoutRid })).json()).name).toBe("mine");
	expect((await call(intruder, "PUT", `${base}/insight/layout/update`, { insightLayoutRid: layout.insightLayoutRid, shouldSetAsUserDefault: true })).status).toBe(200);

	expect((await call(intruder, "POST", `${base}/insight/layout/create`, { name: "global", layout: scope, shouldSetAsGlobalDefault: true })).status).toBe(403);
	expect((await call(intruder, "PUT", `${base}/insight/layout/update`, { insightLayoutRid: layout.insightLayoutRid, shouldSetAsGlobalDefault: true })).status).toBe(403);
	expect((await call(admin, "PUT", `${base}/insight/layout/update`, { insightLayoutRid: layout.insightLayoutRid, shouldSetAsGlobalDefault: true })).status).toBe(200);

	const vos = `ri.hubble.main.versioned-object-set.${crypto.randomUUID()}`;
	expect((await call(owner, "POST", `${base}/insight/analysis/create`, { versionedObjectSetRid: vos, analysis: { analysisSteps: [], note: "mine" } })).status).toBe(200);
	expect((await call(intruder, "POST", `${base}/insight/analysis/update`, { versionedObjectSetRid: vos, analysis: { analysisSteps: [], note: "defaced" } })).status).toBe(403);
	expect((await (await call(owner, "POST", `${base}/insight/analysis/get`, { versionedObjectSetRid: vos })).json()).analysis.note).toBe("mine");
	expect((await call(owner, "POST", `${base}/insight/analysis/update`, { versionedObjectSetRid: vos, analysis: { analysisSteps: [], note: "edited" } })).status).toBe(200);
});
