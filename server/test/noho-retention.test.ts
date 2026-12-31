import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { branches, resources } from "../lib/store";
import soho from "../services/soho-service";

const datasetRid = `ri.foundry.main.dataset.retention-${crypto.randomUUID()}`;
const call = async (suffix: string, method = "GET", body?: unknown, branch = "master") => {
	const encodedBranch = encodeURIComponent(branch);
	const paths: Record<string, string> = {
		retention: `/soho-service/api/noho-retention/${datasetRid}/${encodedBranch}/retention`,
		filters: `/soho-service/api/noho-retention/${datasetRid}/${encodedBranch}/filters`,
		"retention/force": `/soho-service/api/noho-retention/${datasetRid}/${encodedBranch}/retention/force`,
	};
	const url = new URL(`http://localhost${paths[suffix]}`);
	const response = await soho.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => body });
	if (!response) throw new Error(`Unhandled ${url.pathname}`);
	return response;
};

const policy = (olderThan: string) => ({ retentionPolicy: { filterConditions: [{ type: "duration", duration: { column: "created_at", olderThan } }] } });

test("Noho retention persists, updates and isolates branch policies and filters", async () => {
	const branch = `retention/${crypto.randomUUID()}`;
	const createdAt = new Date().toISOString();
	resources.push({ rid: datasetRid, name: "retention test", type: "dataset", parent: null, createdBy: "admin", createdAt, updatedAt: createdAt });
	branches.push({ id: "master", datasetRid, rid: `ri.foundry.main.branch.${crypto.randomUUID()}`, parentBranchId: null, createdAt });
	branches.push({ id: branch, datasetRid, rid: `ri.foundry.main.branch.${crypto.randomUUID()}`, parentBranchId: "master", createdAt });
	try {
		expect(await (await call("retention")).json()).toEqual({ retentionPolicy: null });
		expect(await (await call("filters")).json()).toEqual({ filterConditions: [] });
		const created = await call("retention", "POST", policy("1d"));
		expect(created.status).toBe(200);
		expect(await created.json()).toEqual(policy("1d"));
		expect(await (await call("retention")).json()).toEqual(policy("1d"));
		expect(await (await call("filters")).json()).toEqual(policy("1d").retentionPolicy);
		expect((await call("retention", "POST", policy("2w"), branch)).status).toBe(200);
		expect(await (await call("retention", "GET", undefined, branch)).json()).toEqual(policy("2w"));
		expect((await call("retention", "POST", policy("3h"))).status).toBe(200);
		expect(await (await call("retention")).json()).toEqual(policy("3h"));
		expect(await (await call("filters", "GET", undefined, branch)).json()).toEqual(policy("2w").retentionPolicy);
		expect(await kvGet("noho-retention", JSON.stringify([datasetRid, "master"]))).toEqual({ ...policy("3h"), deleted: false });
		expect((await call("retention", "POST", policy("garbage"))).status).toBe(400);
		expect(await (await call("retention")).json()).toEqual(policy("3h"));
		expect((await call("retention", "DELETE")).status).toBe(200);
		expect(await (await call("retention")).json()).toEqual({ retentionPolicy: null });
		expect(await (await call("filters")).json()).toEqual({ filterConditions: [] });
		expect(await kvGet("noho-retention", JSON.stringify([datasetRid, "master"]))).toEqual({ ...policy("3h"), deleted: true });
		expect((await call("retention/force", "DELETE")).status).toBe(200);
		expect(await kvGet("noho-retention", JSON.stringify([datasetRid, "master"]))).toBeUndefined();
		expect(await (await call("retention")).json()).toEqual({ retentionPolicy: null });
		const constant = { retentionPolicy: { filterConditions: [{ type: "constantFilter", constantFilter: { column: "status", value: "expired" } }] } };
		expect(await (await call("retention", "POST", constant)).json()).toEqual(constant);
		expect(await (await call("filters")).json()).toEqual(constant.retentionPolicy);
		expect(await (await call("retention", "GET", undefined, branch)).json()).toEqual(policy("2w"));
		expect((await call("retention/force", "DELETE", undefined, branch)).status).toBe(200);
		expect(await (await call("retention", "GET", undefined, branch)).json()).toEqual({ retentionPolicy: null });
		expect((await call("retention", "GET", undefined, "missing")).status).toBe(404);
	} finally {
		await call("retention/force", "DELETE");
		await call("retention/force", "DELETE", undefined, branch);
		for (const id of ["master", branch]) {
			const index = branches.findIndex((entry) => entry.datasetRid === datasetRid && entry.id === id);
			if (index >= 0) branches.splice(index, 1);
		}
		const index = resources.findIndex((entry) => entry.rid === datasetRid);
		if (index >= 0) resources.splice(index, 1);
	}
});
