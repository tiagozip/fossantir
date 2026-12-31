import { beforeAll, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, payload: object, status = 200) => {
	const url = new URL(path, "http://localhost");
	const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
	const response = await dispatch(req, url, path);
	expect(response?.status).toBe(status);
	return response?.json();
};

test("file exploration browses source files and previews filtered descendants", async () => {
	const directory = await mkdtemp(join(tmpdir(), "ops027-files-"));
	const previous = process.env.FOSSANTIR_FILES_DIR;
	process.env.FOSSANTIR_FILES_DIR = directory;
	try {
		await mkdir(join(directory, "nested"));
		await writeFile(join(directory, "one.csv"), "id\n1\n");
		await writeFile(join(directory, "nested", "two.csv"), "id\n2\n");
		await writeFile(join(directory, "nested", "notes.txt"), "tiny");
		const source = await call("/magritte-coordinator/api/source-store/source/v3", { name: "Local files", source: { type: "local-files" } });
		const first = await call(`/magritte-coordinator/api/explore/file-based/${source}/get-files`, { root: { pathComponents: [] } });
		expect(first.nodes.map((entry: { name: string }) => entry.name)).toEqual(["nested", "one.csv"]);
		const second = await call(`/magritte-coordinator/api/explore/file-based/${source}/get-files/v2`, { root: { pathComponents: ["nested"] } });
		expect(second.type).toBe("ok");
		expect(second.ok.nodes.map((entry: { name: string }) => entry.name)).toEqual(["notes.txt", "two.csv"]);
		expect(second.ok.nodes.find((entry: { name: string }) => entry.name === "two.csv").sizeInBytes).toBe(5);
		expect(Number.isNaN(Date.parse(second.ok.nodes[0].lastModifiedTime))).toBe(false);
		const filter = { filters: [{ processor: { pattern: "*.csv" } }] };
		const preview = await call(`/magritte-coordinator/api/explore/file-based/${source}/preview-filtered-files`, filter);
		expect(preview.visited).toBe(3);
		expect(preview.nodes.map((entry: { name: string }) => entry.name).sort()).toEqual(["one.csv", "two.csv"]);
		const nested = await call(`/magritte-coordinator/api/explore/file-based/${source}/preview-filtered-files/v2`, { ...filter, root: { pathComponents: ["nested"] } });
		expect(nested.ok.nodes.map((entry: { name: string }) => entry.name)).toEqual(["two.csv"]);
		expect(nested.ok.nodes[0].locator.pathComponents).toEqual(["nested", "two.csv"]);
		expect(await kvGet("exploration-readiness", source)).toMatchObject({ ready: true, sourceId: source });
		await writeFile(join(directory, "nested", "new.csv"), "id\n3\n");
		const refreshed = await call(`/magritte-coordinator/api/explore/file-based/${source}/get-files/v2`, { root: { pathComponents: ["nested"] } });
		expect(refreshed.ok.nodes.map((entry: { name: string }) => entry.name)).toEqual(["new.csv", "notes.txt", "two.csv"]);
		const unmatched = await call(`/magritte-coordinator/api/explore/file-based/${source}/preview-filtered-files/v2`, { filters: [{ processor: { pattern: "*.json" } }] });
		expect(unmatched.ok).toEqual({ nodes: [], visited: 4 });
		const intersected = await call(`/magritte-coordinator/api/explore/file-based/${source}/preview-filtered-files`, {
			filters: [{ processor: { pattern: "*.csv" } }, { processor: { pattern: "nested/two.*" } }],
		});
		expect(intersected.nodes.map((entry: { name: string }) => entry.name)).toEqual(["two.csv"]);
		expect(intersected.nodes[0].sizeInBytes).toBe(5);
		await rm(join(directory, "nested", "two.csv"));
		const afterDeletion = await call(`/magritte-coordinator/api/explore/file-based/${source}/preview-filtered-files/v2`, {
			filters: [{ processor: { pattern: "nested/*.csv" } }],
		});
		expect(afterDeletion.ok.nodes.map((entry: { name: string }) => entry.name)).toEqual(["new.csv"]);
		expect(afterDeletion.ok.visited).toBe(3);
		const refreshedTree = await call(`/magritte-coordinator/api/explore/file-based/${source}/get-files`, { root: { pathComponents: ["nested"] } });
		expect(refreshedTree.nodes.map((entry: { name: string }) => entry.name)).toEqual(["new.csv", "notes.txt"]);
		const invalid = await call(`/magritte-coordinator/api/explore/file-based/${source}/get-files`, { root: { pathComponents: [".."] } }, 400);
		expect(invalid.errorCode).toBe("INVALID_ARGUMENT");
		const invalidFilter = await call(`/magritte-coordinator/api/explore/file-based/${source}/preview-filtered-files/v2`, { filters: [{ processor: {} }] }, 400);
		expect(invalidFilter.errorName).toBe("SourceExploration:UnsupportedExplorationRequest");
		const emptyPreview = await call(`/magritte-coordinator/api/explore/file-based/${source}/preview-filtered-files`, { filters: [{ processor: { pattern: "*.json" } }] });
		expect(emptyPreview).toEqual({ nodes: [], visited: 3 });
		await writeFile(join(directory, "one.csv"), "id\n12345\n");
		const resized = await call(`/magritte-coordinator/api/explore/file-based/${source}/get-files`, { root: { pathComponents: [] } });
		expect(resized.nodes.find((entry: { name: string }) => entry.name === "one.csv").sizeInBytes).toBe(9);
	} finally {
		if (previous === undefined) delete process.env.FOSSANTIR_FILES_DIR;
		else process.env.FOSSANTIR_FILES_DIR = previous;
		await rm(directory, { recursive: true, force: true });
	}
});
