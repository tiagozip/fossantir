import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices, type Ctx, type Service } from "../router";
import { kvGet } from "../db";

import quiver from "../services/quiver";

beforeAll(async () => { await loadServices(); });

const call = async (service: Service, method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({
		path,
		method,
		url,
		req: new Request(url, { method }),
		body: async () => payload,
	} as Ctx);
	expect(response).toBeDefined();
	return response as Response;
};

test("insight analysis is created, loaded and updated by object set", async () => {
	const objectSetRid = `ri.object-set.main.versioned.${crypto.randomUUID()}`;
	const initial = { analysisSteps: [{ type: "filter", value: "open" }], layoutConfigs: { configsByObjectTypeRids: {} } };
	const insightCall = async (suffix: string, payload: unknown) => {
		const paths: Record<string, string> = {
			create: "/hubble-server/api/insight/analysis/create",
			get: "/hubble-server/api/insight/analysis/get",
			update: "/hubble-server/api/insight/analysis/update",
		};
		const url = new URL(paths[suffix], "http://localhost");
		const response = await dispatch(new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }), url, url.pathname);
		expect(response).toBeInstanceOf(Response);
		return response as Response;
	};
	const created = await insightCall("create", {
		versionedObjectSetRid: objectSetRid,
		analysis: initial,
	});
	expect(created.status).toBe(200);
	expect((await created.json()).analysis).toEqual(initial);

	const loaded = await insightCall("get", {
		versionedObjectSetRid: objectSetRid,
	});
	expect((await loaded.json()).analysis.analysisSteps[0].value).toBe("open");

	const layout = { type: "raw", raw: { insightLayout: { initialTab: "TABLE" } } };
	const updatedAnalysis = {
		analysisSteps: [{ type: "filter", value: "closed" }],
		layoutConfigs: { configsByObjectTypeRids: { orders: layout } },
	};
	const updated = await insightCall("update", {
		versionedObjectSetRid: objectSetRid,
		analysis: updatedAnalysis,
	});
	expect(updated.status).toBe(200);
	expect((await updated.json()).analysis.analysisSteps[0].value).toBe("closed");
	const invalidUpdate = await insightCall("update", {
		versionedObjectSetRid: objectSetRid,
		analysis: { analysisSteps: "invalid" },
	});
	expect(invalidUpdate.status).toBe(400);
	expect(await invalidUpdate.json()).toMatchObject({ errorCode: "INVALID_ARGUMENT" });
	const reloaded = await insightCall("get", {
		versionedObjectSetRid: objectSetRid,
	});
	expect(reloaded.status).toBe(200);
	expect(await reloaded.json()).toEqual({ analysis: updatedAnalysis });
	expect(await kvGet("hubble:analyses", objectSetRid)).toEqual(updatedAnalysis);
	const contested = `ri.object-set.main.versioned.${crypto.randomUUID()}`;
	const candidates = [initial, updatedAnalysis];
	const attempts = await Promise.all(candidates.map((analysis) => insightCall("create", { versionedObjectSetRid: contested, analysis })));
	expect(attempts.map((response) => response.status).sort()).toEqual([200, 400]);
	expect(await (await insightCall("get", { versionedObjectSetRid: contested })).json()).toEqual({ analysis: candidates[attempts.findIndex((response) => response.ok)] });
	const duplicate = await insightCall("create", {
		versionedObjectSetRid: objectSetRid,
		analysis: initial,
	});
	expect(duplicate.status).toBe(400);
	const missingRid = `ri.object-set.main.versioned.${crypto.randomUUID()}`;
	const missing = await insightCall("get", {
		versionedObjectSetRid: missingRid,
	});
	expect(missing.status).toBe(404);
	expect(await missing.json()).toMatchObject({ errorCode: "NOT_FOUND", errorName: "Insight:AnalysisNotFound" });
	const missingUpdate = await insightCall("update", {
		versionedObjectSetRid: missingRid,
		analysis: initial,
	});
	expect(missingUpdate.status).toBe(404);
	expect(await missingUpdate.json()).toMatchObject({ errorName: "Insight:AnalysisNotFound" });
	expect(await kvGet("hubble:analyses", missingRid)).toBeUndefined();
	expect(await kvGet("hubble:analyses", objectSetRid)).toEqual(updatedAnalysis);
});

test("quiver analysis operations read and mutate persisted revisions", async () => {
	const firstValue = JSON.stringify({ workspace: { name: "first" } });
	const create = await call(quiver, "POST", "/quiver/api/analysis/v1/create", { value: firstValue });
	const created = await create.json();
	expect(created.rid).toStartWith("ri.quiver.main.analysis.");

	const access = await call(quiver, "POST", `/quiver/api/analysis/v1/access/${created.rid}`, {});
	expect((await access.json()).permissions).toBe("WRITE");
	const translated = await call(quiver, "POST", `/quiver/api/analysis/v1/getTranslatedAnalysis/${created.rid}`, {});
	expect((await translated.json()).stateValue.value).toBe(firstValue);
	const state = await call(quiver, "GET", `/quiver/api/analysis/v1/state/${created.rid}`);
	expect((await state.json()).id).toBe(created.stateId);
	const session = await call(quiver, "POST", `/quiver/api/analysis/v1/session/${created.rid}`, {});
	expect(await session.json()).toBeArray();
	const secondSession = await call(quiver, "POST", `/quiver/api/analysis/v1/session/${created.rid}`, {});
	expect(await secondSession.json()).toBeArray();
	const history = await call(quiver, "POST", `/quiver/api/analysis/v1/analysisHistory/${created.rid}`, { size: 10 });
	expect((await history.json()).history).toHaveLength(1);

	const secondValue = JSON.stringify({ workspace: { name: "second" } });
	const update = await call(quiver, "POST", `/quiver/api/analysis/v1/update/${created.rid}`, {
		value: secondValue,
		prevStateId: created.stateId,
	});
	expect((await update.json()).stateId).not.toBe(created.stateId);
	const after = await call(quiver, "GET", `/quiver/api/analysis/v1/state/${created.rid}`);
	expect((await after.json()).value).toBe(secondValue);
	const translatedAfter = await call(quiver, "POST", `/quiver/api/analysis/v1/getTranslatedAnalysis/${created.rid}`, {});
	expect((await translatedAfter.json()).stateValue.value).toBe(secondValue);

	const autosaved = await call(quiver, "POST", "/quiver/api/analysis/v1/create-autosaved", {
		name: "Autosaved",
		value: JSON.stringify({ workspace: { autosaved: true } }),
	});
	expect((await autosaved.json()).rid).toStartWith("ri.quiver.main.analysis.");
});
