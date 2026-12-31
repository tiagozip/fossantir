import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

const call = async (method: string, path: string, status: number, input = {}) => {
	const url = new URL(path, "http://localhost");
	const response = await dispatch(new Request(url, {
		method,
		headers: { "content-type": "application/json" },
		body: method === "POST" ? JSON.stringify(input) : undefined,
	}), url, path);
	expect(response?.status).toBe(status);
	return status === 204 ? null : response?.json();
};

test("readiness exposes and clears a source session without deleting the source", async () => {
	await loadServices();
	const sourceId = await call("POST", "/magritte-coordinator/api/source-store/source/v3", 200, { name: "readiness fixture", source: { type: "local-files" } });
	const path = `/magritte-coordinator/api/exploration/readiness/source/${sourceId}`;
	expect(await call("GET", path, 200)).toEqual({ sourceId, ready: false });
	const directory = await mkdtemp(join(tmpdir(), "ops027-readiness-"));
	const previous = process.env.FOSSANTIR_FILES_DIR;
	process.env.FOSSANTIR_FILES_DIR = directory;
	try {
		await writeFile(join(directory, "tiny.csv"), "id\n1\n");
		const explore = `/magritte-coordinator/api/explore/file-based/${sourceId}/get-files`;
		await call("POST", explore, 200);
		const readiness = await call("GET", path, 200);
		expect(readiness).toMatchObject({ sourceId, ready: true });
		expect(Number.isFinite(Date.parse(readiness.lastExploredAt))).toBe(true);
		expect(await kvGet("exploration-readiness", sourceId)).toEqual(readiness);
		await call("DELETE", path, 204);
		expect(await kvGet("exploration-readiness", sourceId)).toBeUndefined();
		expect(await call("GET", path, 200)).toEqual({ sourceId, ready: false });
		await call("DELETE", path, 204);
		await call("POST", explore, 200);
		expect(await call("GET", path, 200)).toMatchObject({ sourceId, ready: true });
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_FILES_DIR;
		else process.env.FOSSANTIR_FILES_DIR = previous;
		await rm(directory, { recursive: true, force: true });
	}
	expect(await call("GET", "/magritte-coordinator/api/exploration/readiness/source/missing", 404)).toMatchObject({ errorCode: "NOT_FOUND" });
	expect(await call("DELETE", "/magritte-coordinator/api/exploration/readiness/source/missing", 404)).toMatchObject({ errorCode: "NOT_FOUND" });
});
