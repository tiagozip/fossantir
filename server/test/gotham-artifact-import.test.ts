import { expect, test } from "bun:test";
import service from "../services/gotham-artifact-import";

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`/ai-fde/api${path}`, "http://localhost");
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url), body: async () => value });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("artifact imports persist, filter, update, pause, resume and delete", async () => {
	const namespace = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const created = await (await call("PUT", "/artifact-import/create", { foundryNamespaceRid: namespace, gothamNamespaceRid: "remote", classificationMarkings: ["marking"] })).json();
	const rid = created.artifactImportRid;
	expect(created.status).toBe("ENABLED");
	expect((await (await call("GET", `/artifact-import/${rid}`)).json()).config.classificationMarkings).toEqual(["marking"]);
	expect((await (await call("GET", `/artifact-import/${namespace}/all`)).json()).map((x: { artifactImportRid: string }) => x.artifactImportRid)).toContain(rid);
	expect(await (await call("GET", "/artifact-import/other/all")).json()).toEqual([]);
	await call("PUT", "/artifact-import/update-config", { artifactImportRid: rid, config: { artifactCountPerPage: 12 } });
	expect((await (await call("GET", `/artifact-import/${rid}`)).json()).config).toEqual({ classificationMarkings: ["marking"], artifactCountPerPage: 12 });
	expect((await (await call("PUT", `/artifact-import/${rid}/pause`)).json()).status).toBe("PAUSED");
	expect((await (await call("PUT", `/artifact-import/${rid}/resume`)).json()).status).toBe("ENABLED");
	expect((await call("DELETE", `/artifact-import/${rid}`)).status).toBe(200);
	expect((await call("GET", `/artifact-import/${rid}`)).status).toBe(404);
});
