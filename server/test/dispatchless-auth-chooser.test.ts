import { expect, test } from "bun:test";
import { kvSet } from "../db";
import { fallbackUser } from "../lib/current-user";
import { resources } from "../lib/store";
import { artifacts, saveArtifacts } from "../services/artifact-service";
import { authConfig } from "../services/auth-config";
import chooser from "../services/dispatchless-auth-chooser";

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`/ai-fde/api${path}`, "http://localhost");
	const response = await chooser.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => body ?? {} });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("dispatchless auth chooser loads presets, datasets, markings and evaluates artifact security", async () => {
	await kvSet("multipass-markings", "state", { markings: [{ id: "marking-held", categoryId: "cat-1", isDeleted: false, access: [fallbackUser.id] }] });
	const dataset = resources.find((item) => item.type === "dataset");
	if (!dataset) throw new Error("seed needs a dataset");

	const available = await (await call("GET", "/artifact-auth-chooser/available-data-sets-and-markings")).json();
	expect(available.dataSets.some((item: { rid: string }) => item.rid === dataset.rid)).toBe(true);
	expect(available.markings).toEqual([{ id: "marking-held", categoryId: "cat-1" }]);

	const presetUrl = new URL("/ai-fde/api/application/configs/custom/appconfig-enterprise-auth-presets-config/write", "http://localhost");
	expect((await authConfig.handle({ req: new Request(presetUrl, { method: "PUT" }), url: presetUrl, path: presetUrl.pathname, method: "PUT", body: async () => ({ documentId: "default", writePayload: { content: { presets: [{ id: "internal", markingIds: ["marking-held"] }] } } }) }))?.status).toBe(200);
	expect((await (await call("GET", "/artifact-auth-chooser/load-presets")).json()).presets).toContainEqual({ id: "internal", markingIds: ["marking-held"] });

	expect(await (await call("PUT", "/artifact-auth-chooser/evaluate-authorization", { dataSetRids: [dataset.rid], markingIds: ["marking-held"] })).json()).toMatchObject({ allowed: true, deniedDataSetRids: [], missingMarkingIds: [] });
	expect(await (await call("PUT", "/artifact-auth-chooser/evaluate-authorization", { dataSetRids: ["ri.foundry.main.dataset.missing"], markingIds: ["marking-unheld"] })).json()).toMatchObject({ allowed: false, deniedDataSetRids: ["ri.foundry.main.dataset.missing"], missingMarkingIds: ["marking-unheld"] });

	const artifactId = `ri.artifact.main.item.${crypto.randomUUID()}`;
	artifacts.set(artifactId, { id: artifactId, type: "report", name: "Secured", createdAt: "", modifiedAt: "", createdBy: fallbackUser.id, data: { markings: ["marking-held"], authorizationSelection: { dataSetRids: [dataset.rid], markingIds: ["marking-held"] } } });
	await saveArtifacts();
	expect((await (await call("PUT", "/artifact-auth-chooser/load-authorization-selection", { artifactId })).json()).authorizationSelection).toEqual({ dataSetRids: [dataset.rid], markingIds: ["marking-held"] });
	expect((await (await call("PUT", "/artifact-auth-chooser/evaluate-artifact-authorization", { artifactId })).json()).allowed).toBe(true);
	expect((await (await call("PUT", "/artifact-auth-chooser/is-artifact-security-change-allowed", { artifactId, authorizationSelection: { dataSetRids: [dataset.rid], markingIds: ["marking-held"] } })).json()).allowed).toBe(true);
	expect((await (await call("PUT", "/artifact-auth-chooser/is-artifact-security-change-allowed", { artifactId, authorizationSelection: { dataSetRids: [dataset.rid], markingIds: [] } })).json()).allowed).toBe(false);
	expect((await call("PUT", "/artifact-auth-chooser/load-authorization-selection", { artifactId: "missing" })).status).toBe(404);
});
