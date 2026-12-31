import { expect, test } from "bun:test";
import { pg } from "../db";
import { dispatch, loadServices } from "../router";

await loadServices();

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost/aip-analyst/api${path}`);
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "GET" ? undefined : JSON.stringify(body),
	}), url, url.pathname);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("versioned analysis reads return the exact persisted revision through the router", async () => {
	const created = await call("POST", "/analysis/create", { analysisName: "Revision lookup" });
	expect(created.status).toBe(200);
	const { analysisRid } = await created.json();
	for (const [index, prompt] of ["original prompt", "revised prompt"].entries()) {
		const update = await call("POST", "/analysis/update", {
			analysisRid,
			expectedLatestVersion: index,
			analysisContent: { analystAnalysisContentV1: { prompt } },
		});
		expect(update.status).toBe(200);
		expect(await update.json()).toEqual({ analysisVersion: index + 1 });
	}
	for (const version of [0, 1, 2]) {
		const response = await call("GET", `/analysis/get/${analysisRid}/${version}`);
		expect(response.status).toBe(200);
		const value = await response.json();
		const [stored] = await pg`select content, created_by, created_at from aip_analyst_versions
			where rid = ${analysisRid} and version = ${version}`;
		expect(value).toEqual({
			analysisRid,
			analysisVersion: version,
			analysisContent: stored.content,
			createdBy: stored.created_by,
			createdAt: new Date(stored.created_at).toISOString(),
		});
		if (version) expect(value.analysisContent.analystAnalysisContentV1.prompt).toBe(version === 1 ? "original prompt" : "revised prompt");
	}
	const encoded = await call("GET", `/analysis/get/${encodeURIComponent(analysisRid).replaceAll(".", "%2E")}/1`);
	expect(encoded.status).toBe(200);
	expect((await encoded.json()).analysisContent.analystAnalysisContentV1.prompt).toBe("original prompt");
	const latest = await call("GET", `/analysis/get-latest/${analysisRid}`);
	const current = await call("GET", `/analysis/get/${analysisRid}/2`);
	expect(latest.status).toBe(200);
	expect(current.status).toBe(200);
	expect(await latest.json()).toEqual(await current.json());
	const other = await call("POST", "/analysis/create", { analysisName: "Independent revision history" });
	expect(other.status).toBe(200);
	const { analysisRid: otherRid } = await other.json();
	const absent = await call("GET", `/analysis/get/${otherRid}/2`);
	expect(absent.status).toBe(404);
	expect((await absent.json()).errorName).toBe("AipAnalystAnalysisService:AnalysisNotFound");
	for (const version of ["3", "-1", "1.5", "2147483648", "not-a-version", "%FF"]) {
		const missing = await call("GET", `/analysis/get/${analysisRid}/${version}`);
		expect(missing.status).toBe(404);
		expect((await missing.json()).errorName).toBe("AipAnalystAnalysisService:AnalysisNotFound");
	}
});
