import { expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (path: string, method = "GET", payload?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await dispatch(new Request(url, { method, body: payload === undefined ? undefined : JSON.stringify(payload) }), url, url.pathname);
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("ModelV3Service reads and updates versions and their visibility", async () => {
	const variant = await call("/model/v2", "POST", { displayName: "V3 model" });
	const version = await call(`/model/v3/${variant.rid}`, "POST", { description: "initial", data: { type: "concrete", concrete: { inputs: { speed: { type: "double" } }, outputs: {} } } });
	const rid = version.rid;
	const configRid = await call(`/model/v2/config/${rid}`, "PUT", {});
	expect((await call(`/model/v3/config/${configRid}`)).modelVersionRid).toBe(rid);
	const updatedConfig = await call(`/model/v3/config/${configRid}`, "POST", { description: "v3 draft", metadata: { owner: "test" } });
	expect(updatedConfig.description).toBe("v3 draft");
	expect((await call(`/model/v3/config/${configRid}`)).metadata.owner).toBe("test");
	await call(`/model/v2/config/${configRid}/publish`, "POST", { message: "ready" });
	const published = await call(`/model/v3/${variant.rid}/version/${rid}/config/published`);
	expect(published[configRid].message).toBe("ready");
	expect((await call(`/model/v3/${variant.rid}/version/${rid}`)).rid).toBe(rid);
	const listed = await call("/model/v3/versions", "POST", { modelVersionRids: [rid, "missing"] });
	expect(Object.keys(listed.modelVersions)).toEqual([rid]);
	expect((await call(`/model/v3/${rid}`)).description).toBe("initial");
	await call(`/model/v3/version/${rid}`, "POST", { description: "updated" });
	expect((await call(`/model/v3/${rid}`)).description).toBe("updated");
	await call(`/model/v3/version/${rid}/hide`, "POST", {});
	expect((await call(`/model/v3/${rid}`)).hidden).toBe(true);
	await call(`/model/v3/version/${rid}/unhide`, "POST", {});
	expect((await call(`/model/v3/${rid}`)).hidden).toBe(false);
	const bulk = await call("/model/v3/bulk/version", "POST", { modelVersionRids: [rid, "missing"] });
	expect(Object.keys(bulk.modelVersions)).toEqual([rid]);
	expect(bulk.modelVersions[rid].description).toBe("updated");
	const codegen = await call("/model/v3/codegen", "POST", { modelVersionRids: [rid, "missing"] });
	expect(Object.keys(codegen.models)).toEqual([rid]);
	expect(codegen.models[rid].data.concrete.inputs.speed.type).toBe("double");
});
