import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { resources } from "../lib/store";
import compass from "../services/compass";
import { compassExtras } from "../services/compass-extras";

const call = async (path: string, method = "POST", payload: unknown = {}) => {
	const url = new URL(`http://localhost/compass/api${path}`);
	const ctx = { req: new Request(url, { method }), url, path: url.pathname, method, body: async () => payload };
	const response = (await compass.handle(ctx)) ?? (await compassExtras.handle(ctx));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const data = response.status === 204 ? null : await response.json();
	return { status: response.status, data };
};

const dataset = resources.find((resource) => resource.type === "dataset") ?? resources[0];

test("compass resource branch create, update, delete and batch branch lookup persist in postgres", async () => {
	const name = `compass-${crypto.randomUUID().slice(0, 8)}`;
	const created = await call(`/resources/${encodeURIComponent(dataset.rid)}/branch`, "POST", { name, markings: ["m-1"] });
	expect(created.status).toBe(200);
	const branchRid = created.data.rid;
	expect(created.data.name).toBe(name);
	expect(created.data.markings).toEqual(["m-1"]);

	const updated = await call(`/resources/${encodeURIComponent(dataset.rid)}/branch/${encodeURIComponent(branchRid)}`, "POST", { name, markings: ["m-2"] });
	expect(updated.status).toBe(200);
	expect(updated.data.markings).toEqual(["m-2"]);

	const v2 = await call("/resources/batch/branches-by-name/v2", "POST", {
		ridAndBranchNames: [
			{ rid: dataset.rid, branchName: name },
			{ rid: dataset.rid, branchName: "missing" },
		],
	});
	expect(v2.status).toBe(200);
	expect(v2.data.branches[dataset.rid][name][0].branch.rid).toBe(branchRid);
	expect(v2.data.branches[dataset.rid][name][0].markings).toEqual(["m-2"]);
	expect(v2.data.branches[dataset.rid].missing).toEqual([]);

	const deleted = await call(`/resources/${encodeURIComponent(dataset.rid)}/branch/${encodeURIComponent(branchRid)}`, "DELETE");
	expect(deleted.status).toBe(204);
	expect((await call(`/resources/${encodeURIComponent(dataset.rid)}/branch/${encodeURIComponent(branchRid)}`, "DELETE")).status).toBe(404);
	expect(
		(await call("/resources/batch/branches-by-name/v2", "POST", { ridAndBranchNames: [{ rid: dataset.rid, branchName: name }] })).data.branches[dataset.rid][name],
	).toEqual([]);
});

test("compass batch branch set, patch and delete update postgres state and batch lookup", async () => {
	const nameA = `set-${crypto.randomUUID().slice(0, 8)}`;
	const nameB = `patch-${crypto.randomUUID().slice(0, 8)}`;
	const old = await call(`/resources/${dataset.rid}/branch`, "POST", { name: `old-${crypto.randomUUID()}` });
	const setRes = await call("/batch/branches", "POST", { branches: { [dataset.rid]: [{ name: nameA, markings: ["a"] }] } });
	expect(setRes.status).toBe(200);
	expect(setRes.data.branches[dataset.rid]).toHaveLength(1);
	expect(setRes.data.branches[dataset.rid][0].markings).toEqual(["a"]);
	expect((await kvGet<Array<{ rid: string }>>("compass-branches", dataset.rid))?.some((b) => b.rid === old.data.rid)).toBe(false);
	const ridA = setRes.data.branches[dataset.rid].find((branch: { name: string }) => branch.name === nameA).rid;

	const patchRes = await call("/batch/branches/patch", "POST", {
		branches: {
			[dataset.rid]: [
				{ rid: ridA, name: nameA, markings: ["a-patched"] },
				{ name: nameB, markings: ["b"] },
			],
		},
	});
	expect(patchRes.status).toBe(200);
	const ridB = patchRes.data.branches[dataset.rid].find((branch: { name: string }) => branch.name === nameB).rid;

	const v2 = await call("/resources/batch/branches-by-name/v2", "POST", {
		ridAndBranchNames: [
			{ rid: dataset.rid, branchName: nameA },
			{ rid: dataset.rid, branchName: nameB },
		],
	});
	expect(v2.data.branches[dataset.rid][nameA][0].markings).toEqual(["a-patched"]);
	expect(v2.data.branches[dataset.rid][nameB][0].branch.rid).toBe(ridB);
	expect(v2.data.branches[dataset.rid][nameB][0].markings).toEqual(["b"]);

	const stored = await kvGet<Array<{ rid: string; name: string }>>("compass-branches", dataset.rid);
	expect(stored?.some((branch) => branch.rid === ridA)).toBe(true);
	expect(stored?.some((branch) => branch.rid === ridB)).toBe(true);

	const deleted = await call("/batch/branches", "DELETE", { branches: { [dataset.rid]: [ridA, ridB] } });
	expect(deleted.status).toBe(204);
	const after = await kvGet<Array<{ rid: string }>>("compass-branches", dataset.rid);
	expect(after?.some((branch) => branch.rid === ridA || branch.rid === ridB)).toBe(false);
});
