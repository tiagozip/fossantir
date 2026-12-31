import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { commitCsv, createDatasetAt } from "../lib/dataset-write";
import { dataDir, resources } from "../lib/store";
import { execute } from "../query/executor";
import { scan } from "../query/plan";
import { dispatch, loadServices } from "../router";

const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;
const suffix = crypto.randomUUID().slice(0, 8);

let alice: CurrentUser;
let victimRid = "";
let ownRid = "";

const as = (u: { id: string; username: string }): CurrentUser => ({
	id: u.id,
	username: u.username,
	displayName: u.username,
	email: "",
	isAdmin: false,
});

const call = async (
	user: CurrentUser,
	method: string,
	path: string,
	payload?: unknown,
) => {
	const url = new URL(`http://localhost/contour/api${path}`);
	const req = new Request(url, {
		method,
		headers: payload === undefined ? {} : { "content-type": "application/json" },
		body: payload === undefined ? undefined : JSON.stringify(payload),
	});
	return userContext.run(
		user,
		async () => (await dispatch(req, url, url.pathname)) ?? new Response("{}"),
	);
};

const fields = [{ name: "secret", type: "STRING", nullable: false }];

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	const a = await createUser({ username: `sl49-alice-${suffix}`, isAdmin: false });
	alice = as(a);
	victimRid = createDatasetAt(`/Home/sl49-victim-${suffix}`);
	commitCsv(victimRid, "master", "SNAPSHOT", "secret\nhunter2\n", fields);
	ownRid = createDatasetAt(`/Home/sl49-own-${suffix}`);
	commitCsv(ownRid, "master", "SNAPSHOT", "secret\nmine\n", fields);
	for (const rid of [victimRid, ownRid]) {
		const resource = resources.find((item) => item.rid === rid);
		if (resource) resource.createdBy = rid === ownRid ? alice.id : "someone-else";
	}
	await execute(scan(victimRid));
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

test("a contour expression cannot read dataset files the caller may not scan", async () => {
	const materialized = join(dataDir, "datasets");
	const direct = await call(alice, "POST", "/refs", { id: victimRid, refName: "direct" });
	expect(await direct.text()).not.toContain("ri.contour.main.ref");
	const ref = await (
		await call(alice, "POST", "/refs", { id: ownRid, refName: "probe" })
	).json();
	expect(typeof ref?.id?.rid).toBe("string");
	await call(alice, "POST", `/results/v2/refs/${ref.id.rid}/nodes/${ref.head.id}/compute`, {});
	expect(existsSync(materialized)).toBe(true);

	const glob = `${materialized.replaceAll("'", "''")}/*/*/*/*.csv`;
	for (const expression of [
		`(SELECT string_agg(secret, ',') FROM read_csv('${glob}')) || ''`,
		`(SELECT string_agg(file, ',') FROM glob('${materialized.replaceAll("'", "''")}/**')) || ''`,
		`(SELECT string_agg(content, ',') FROM read_text('${glob}')) || ''`,
	]) {
		const addedResponse = await call(
			alice,
			"POST",
			`/refs/${ref.id.rid}/nodes?parentNodeId=${ref.head.id}`,
			{
				boardType: "expression",
				boardState: {
					"@type": "ExpressionBoardStateV4",
					action: "ADD_NEW_COLUMN",
					expressions: [{ columnName: "leaked", expression }],
					groupByExpressions: [],
				},
				parameters: {},
			},
		);
		const added = await addedResponse.json();
		const nodeId = added?.ref?.head?.id ?? added?.metadata?.id?.id;
		if (typeof nodeId !== "string") continue;
		const submittedResponse = await call(
			alice,
			"POST",
			`/results/v2/refs/${ref.id.rid}/nodes/${nodeId}/compute`,
			{},
		);
		const submitted = await submittedResponse.json();
		const jobId = submitted?.main?.jobSucceeded?.jobId;
		let text = JSON.stringify(submitted);
		if (typeof jobId === "string") {
			const result = await call(
				alice,
				"GET",
				`/results/v2/refs/${ref.id.rid}/jobs/${jobId}`,
			);
			text = await result.text();
		}
		expect(text).not.toContain("hunter2");
		expect(text).not.toContain(materialized);
	}
});

test("ordinary contour expressions over the caller's own columns still compute", async () => {
	const ref = await (
		await call(alice, "POST", "/refs", { id: ownRid, refName: "legit" })
	).json();
	const added = await (
		await call(alice, "POST", `/refs/${ref.id.rid}/nodes?parentNodeId=${ref.head.id}`, {
			boardType: "expression",
			boardState: {
				"@type": "ExpressionBoardStateV4",
				action: "ADD_NEW_COLUMN",
				expressions: [
					{ columnName: "shout", expression: "upper($secret) || '!'" },
					{ columnName: "size", expression: "length($secret) + 1" },
				],
				groupByExpressions: [],
			},
			parameters: {},
		})
	).json();
	const nodeId = added?.ref?.head?.id;
	expect(typeof nodeId).toBe("string");
	const submitted = await (
		await call(alice, "POST", `/results/v2/refs/${ref.id.rid}/nodes/${nodeId}/compute`, {})
	).json();
	const jobId = submitted?.main?.jobSucceeded?.jobId;
	expect(typeof jobId).toBe("string");
	const result = await (
		await call(alice, "GET", `/results/v2/refs/${ref.id.rid}/jobs/${jobId}`)
	).json();
	const table = result.latitudeResult;
	expect(table.results[table.columns.indexOf("shout")]).toEqual(["MINE!"]);
	expect(table.results[table.columns.indexOf("size")]).toEqual([5]);
});
