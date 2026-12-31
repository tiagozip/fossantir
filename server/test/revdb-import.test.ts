import { expect, test } from "bun:test";
import revDbImport from "../services/revdb-import";

const base = "/ai-fde/api";
const call = async (method: string, path: string, value?: unknown, expectedStatus = 200) => {
	const url = new URL(`${base}${path}`, "http://localhost");
	const response = await revDbImport.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => value });
	expect(response?.status).toBe(expectedStatus);
	return response?.json();
};

test("revdb import lifecycle persists config, jobs, replacement and reimport state", async () => {
	const rid = `import-${crypto.randomUUID()}`;
	const namespaceRid = `namespace-${crypto.randomUUID()}`;
	const enabled = await call("PUT", "/revdb-import/enable", { importRid: rid, namespaceRid, source: "gotham" });
	expect(enabled).toMatchObject({ importRid: rid, namespaceRid, state: "ENABLED" });
	expect(await call("GET", `/revdb-import/${rid}`)).toEqual(enabled);
	expect(await call("GET", `/revdb-import/${namespaceRid}/all`)).toEqual({ imports: [enabled] });

	expect(await call("PUT", `/revdb-import/${rid}/config`, { mode: "incremental" })).toMatchObject({ mode: "incremental" });
	expect(await call("GET", `/revdb-import/${rid}`)).toMatchObject({ source: "gotham", mode: "incremental" });
	expect(await call("POST", `/revdb-import/${rid}/pxml-parse/build`, { objectIds: ["object-1", "object-2"] })).toMatchObject({ parseState: "SUCCEEDED" });
	expect(await call("GET", `/revdb-import/reimport/${rid}/objects`)).toEqual({ objectIds: ["object-1", "object-2"] });
	expect(await call("PUT", `/revdb-import/${rid}/rerun-parse-job-with-debug`)).toMatchObject({ parseState: "RUNNING", debugParseRuns: 1 });
	expect(await call("PUT", `/revdb-import/${rid}/cancel-running-parse-job`)).toMatchObject({ parseState: "CANCELED" });
	expect(await call("PUT", `/revdb-import/${rid}/rerun-import-job-with-debug`)).toMatchObject({ importState: "RUNNING", debugImportRuns: 1 });
	expect(await call("PUT", `/revdb-import/${rid}/cancel-running-import-job`)).toMatchObject({ importState: "CANCELED" });
	expect(await call("PUT", `/revdb-import/${rid}/pxml-import/replacement/start`)).toMatchObject({ replacementRunning: true });
	expect(await call("GET", `/revdb-import/${rid}/status`)).toMatchObject({ replacementRunning: true });
	expect(await call("PUT", `/revdb-import/${rid}/pxml-import/replacement/stop`)).toMatchObject({ replacementRunning: false });
	expect(await call("PUT", `/revdb-import/reimport/${rid}`, { objectIds: ["object-3"] })).toEqual({ enabled: true, objectIds: ["object-3"] });
	expect(await call("PUT", `/revdb-import/reimport/${rid}/disable`)).toEqual({ enabled: false, objectIds: ["object-3"] });
	expect(await call("GET", `/revdb-import/reimport/${rid}/objects`)).toEqual({ objectIds: ["object-3"] });
	expect(await call("PUT", `/revdb-import/${rid}/pause`)).toMatchObject({ state: "PAUSED" });
	expect(await call("GET", `/revdb-import/${rid}/status`)).toMatchObject({ state: "PAUSED", parseState: "CANCELED", importState: "CANCELED", replacementRunning: false, debugParseRuns: 1, debugImportRuns: 1 });
	expect(await call("DELETE", `/revdb-import/${rid}`)).toEqual({ importRid: rid, disabled: true });
	expect(await call("GET", `/revdb-import/${rid}`, undefined, 404)).toMatchObject({ errorCode: "NOT_FOUND", parameters: { importRid: rid } });
	expect(await call("GET", `/revdb-import/${namespaceRid}/all`)).toEqual({ imports: [] });
});
