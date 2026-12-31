import { expect, test } from "bun:test";
import { kvGet, migrate } from "../db";
import { fallbackUser, userContext } from "../lib/current-user";
import { resources } from "../lib/store";
import { loadServices, dispatch } from "../router";

const base = "/stemma-pull-request/api";
const rid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await dispatch(new Request(url, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), url, url.pathname);
	expect(response?.status).toBeGreaterThanOrEqual(200);
	expect(response?.status).toBeLessThan(300);
	return response as Response;
};

test("enabled and required checks persist and filter by repository and branch", async () => {
	await migrate();
	await loadServices();
	const check = { serviceId: "jemma", id: "unit" };
	const at = `/enabled-checks/enabled/${rid}/jemma/unit`;
	expect(await (await call("GET", `/enabled-checks/available/${rid}`)).json()).toEqual([]);
	await call("PUT", at, true);
	expect(await (await call("GET", `/enabled-checks/enabled/${rid}`)).json()).toEqual([check]);
	expect(await (await call("GET", `/enabled-checks/available/${rid}`)).json()).toEqual([check]);
	const branch = `/enabled-checks/required/${rid}/main`;
	await Promise.all([
		call("PUT", `/enabled-checks/required/${rid}/main/jemma/unit`, true),
		call("PUT", `/enabled-checks/required/${rid}/main/jemma/lint`, true),
	]);
	const lint = { serviceId: "jemma", id: "lint" };
	expect(await (await call("GET", branch)).json()).toEqual(expect.arrayContaining([check, lint]));
	await call("PUT", `/enabled-checks/required/${rid}/main/jemma/lint`, false);
	expect(await (await call("GET", branch)).json()).toEqual([check]);
	expect(await kvGet("stemma-enabled-checks", rid)).toMatchObject({ required: { main: [check] } });
	expect(await (await call("POST", `/enabled-checks/required/${rid}`, ["main", "dev"])).json()).toEqual({ main: [check], dev: [] });
	expect(await (await call("POST", "/enabled-checks/required/batch", { [rid]: ["main", "dev"] })).json()).toEqual({ [rid]: { main: [check], dev: [] } });
	const isolatedRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	await call("PUT", `/enabled-checks/required/${isolatedRid}/dev/jemma/lint`, true);
	expect(await (await call("POST", "/enabled-checks/required/batch", { [rid]: ["main", "dev"], [isolatedRid]: ["main", "dev"] })).json()).toEqual({
		[rid]: { main: [check], dev: [] },
		[isolatedRid]: { main: [], dev: [lint] },
	});
	const reject = async (method: string, path: string, body: unknown) => {
		const url = new URL(`http://localhost${base}${path}`);
		const response = await dispatch(new Request(url, { method, body: JSON.stringify(body) }), url, url.pathname);
		expect(response?.status).toBe(400);
	};
	await reject("PUT", `${branch}/jemma/unit`, "yes");
	await reject("POST", "/enabled-checks/required/batch", [rid]);
	await reject("POST", "/enabled-checks/required/batch", { [rid]: "main" });
	await reject("POST", `/enabled-checks/required/${rid}`, [1]);
	const other = `${rid}-other`;
	expect(await (await call("GET", `/enabled-checks/required/${other}/main`)).json()).toEqual([]);
	expect(await (await call("GET", `/enabled-checks/required/${rid}/__proto__`)).json()).toEqual([]);
	await call("PUT", `${branch}/jemma/unit`, false);
	await call("PUT", at, false);
	expect(await (await call("GET", branch)).json()).toEqual([]);
	expect(await (await call("GET", `/enabled-checks/enabled/${rid}`)).json()).toEqual([lint]);
});

test("merge modes retain enabled and default settings across batch reads", async () => {
	await migrate();
	await loadServices();
	const first = await (await call("GET", `/repos/${rid}/merge/modes`)).json();
	expect(first.mergeModeStates[0].mode).toBe("MERGE_FF");
	const disabled = await (await call("PUT", `/repos/${rid}/merge/modes`, { mode: "MERGE_FF", isActivated: false })).json();
	expect(disabled.mergeModeStates.find((s: { mode: string }) => s.mode === "MERGE_FF").isActivated).toBe(false);
	const changed = await (await call("PUT", `/repos/${rid}/merge/modes/default`, "SQUASH_AND_MERGE")).json();
	expect(changed.defaultMergeMode).toBe("SQUASH_AND_MERGE");
	expect(changed.mergeModeStates.find((s: { mode: string }) => s.mode === "MERGE_FF").isActivated).toBe(false);
	const batch = await (await call("POST", "/repos/merge/modes/batch", [rid, "other"])).json();
	expect(batch[rid]).toEqual(await (await call("GET", `/repos/${rid}/merge/modes`)).json());
	expect(batch.other.mergeModeStates).toHaveLength(3);
	expect(batch.other.defaultMergeMode).toBe("MERGE_NO_FF");
	expect(await (await call("POST", "/repos/merge/modes/batch", [])).json()).toEqual({});
	expect(await (await call("POST", "/repos/merge/modes/batch", [rid, rid])).json()).toEqual({ [rid]: changed });
	expect(await kvGet("stemma-merge-modes", "other")).toBeUndefined();
	expect(batch.other.mergeModeStates.every((state: { isActivated: boolean }) => state.isActivated)).toBe(true);
	await call("PUT", `/repos/${rid}/merge/modes`, { mode: "MERGE_FF", isActivated: true });
	const reactivated = await (await call("POST", "/repos/merge/modes/batch", [rid])).json();
	expect(reactivated[rid].mergeModeStates.find((state: { mode: string }) => state.mode === "MERGE_FF").isActivated).toBe(true);
	await call("PUT", `/repos/${rid}/merge/modes`, { mode: "MERGE_FF", isActivated: false });
	expect(await kvGet("stemma-merge-modes", rid)).toEqual(changed);

	const rejected = async (path: string, body: unknown) => {
		const url = new URL(`http://localhost${base}${path}`);
		const response = await dispatch(new Request(url, { method: path.endsWith("/batch") ? "POST" : "PUT", body: JSON.stringify(body) }), url, url.pathname);
		expect(response?.status).toBe(400);
	};
	await rejected(`/repos/${rid}/merge/modes/default`, "MERGE_FF");
	await rejected(`/repos/${rid}/merge/modes`, { mode: "unknown", isActivated: true });
	await rejected(`/repos/${rid}/merge/modes`, null);
	await rejected("/repos/merge/modes/batch", { repositoryRids: [null] });
	await call("PUT", `/repos/${rid}/merge/modes`, { mode: "SQUASH_AND_MERGE", isActivated: false });
	const fallback = await (await call("GET", `/repos/${rid}/merge/modes`)).json();
	expect(fallback.defaultMergeMode).toBe("MERGE_NO_FF");
	await rejected(`/repos/${rid}/merge/modes`, { mode: "MERGE_NO_FF", isActivated: false });
	expect(await (await call("GET", `/repos/${rid}/merge/modes`)).json()).toEqual(fallback);

	const restricted = `${rid}-restricted`;
	resources.push({ ...resources[0], rid: restricted, type: "code-repository", organization: "other-organization" });
	try {
		await userContext.run({ ...fallbackUser, isAdmin: false }, async () => {
			for (const [method, path, value] of [
				["PUT", `/repos/${restricted}/merge/modes`, { mode: "MERGE_FF", isActivated: false }],
				["PUT", `/repos/${restricted}/merge/modes/default`, "MERGE_FF"],
				["POST", "/repos/merge/modes/batch", [rid, restricted]],
			] as const) {
				const url = new URL(`http://localhost${base}${path}`);
				const response = await dispatch(new Request(url, { method, body: JSON.stringify(value) }), url, url.pathname);
				expect(response?.status).toBe(404);
			}
		});
		expect(await kvGet("stemma-merge-modes", restricted)).toBeUndefined();
	} finally {
		resources.splice(resources.findIndex((resource) => resource.rid === restricted), 1);
	}

	const parallelRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	await Promise.all([
		call("PUT", `/repos/${parallelRid}/merge/modes`, { mode: "MERGE_FF", isActivated: false }),
		call("PUT", `/repos/${parallelRid}/merge/modes`, { mode: "SQUASH_AND_MERGE", isActivated: false }),
	]);
	const parallel = await (await call("POST", "/repos/merge/modes/batch", { repositoryRids: [parallelRid] })).json();
	expect(parallel[parallelRid].mergeModeStates.filter((state: { isActivated: boolean }) => state.isActivated)).toEqual([
		{ mode: "MERGE_NO_FF", isActivated: true },
	]);
});
