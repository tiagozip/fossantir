import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { byRid } from "../lib/store";
import service from "../services/ai-fde";

const base = "/ai-fde/api";
const call = async (path: string, method = "GET", body?: unknown, status = 200) => {
	const url = new URL(base + path, "http://localhost");
	const response = await service.handle({ path: url.pathname, method, url, req: new Request(url, { method }), body: async () => body });
	expect(response?.status).toBe(status);
	return response?.json();
};

test("glutton import lifecycle persists configuration, jobs and namespace membership", async () => {
	const namespace = `ri.compass.main.folder.${crypto.randomUUID()}`;
	const remote = `ri.gotham.main.namespace.${crypto.randomUUID()}`;
	const created = await call("/glutton-import/enable", "PUT", { foundryNamespaceRid: namespace, gothamNamespaceRid: remote, classificationMarkings: ["secret"] });
	const rid = created.importRid;
	expect(created.state).toBe("ENABLED");
	expect(byRid(created.gothamToGluttonDatasetRid)?.type).toBe("dataset");
	expect((await call(`/glutton-import/${namespace}/all`)).gluttonImports.map((v: { importRid: string }) => v.importRid)).toContain(rid);
	expect((await call(`/glutton-import/${crypto.randomUUID()}/all`)).gluttonImports).toEqual([]);
	await call("/glutton-import/update-config", "PUT", { importRid: rid, config: { objectLimit: 17, classificationMarkings: ["new"] } });
	const loaded = await call(`/glutton-import/${rid}`);
	expect(loaded.config.objectLimit).toBe(17);
	expect(loaded.classificationMarkings).toEqual(["new"]);
	const built = await call(`/glutton-import/${rid}/build`, "PUT");
	expect((await kvGet<{state: string}>("glutton-import-jobs", built.runningJobRid))?.state).toBe("QUEUED");
	await call(`/glutton-import/${rid}/cancel-running-glutton-job`, "PUT");
	expect((await kvGet<{state: string}>("glutton-import-jobs", built.runningJobRid))?.state).toBe("CANCELED");
	expect((await call(`/glutton-import/${rid}`)).runningJobRid).toBeUndefined();
	await call(`/glutton-import/${rid}/pause`, "PUT");
	expect((await call(`/glutton-import/${rid}`)).state).toBe("PAUSED");
	await call(`/glutton-import/${rid}/build`, "PUT", {}, 400);
	await call(`/glutton-import/${rid}`, "DELETE");
	await call(`/glutton-import/${rid}`, "GET", undefined, 404);
	expect((await call(`/glutton-import/${remote}/all`)).gluttonImports).toEqual([]);
});
