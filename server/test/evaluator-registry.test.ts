import { expect, test } from "bun:test";
import { kvGet } from "../db";
import { conjureRequest } from "./helpers/conjure-request";

const call = async (
	method: string,
	path: string,
	payload?: unknown,
	status = 200,
) => {
	const response = await conjureRequest(method, path, payload);
	expect(response.status).toBe(status);
	return status === 204 ? null : response.json();
};

test("registry shares evaluator versions and archived state with objective configuration", async () => {
	const objectiveRid = `objective-${crypto.randomUUID()}`;
	const prefix = "/foundry-ml/api/evaluations/v1/registry";
	const definition = {
		name: "accuracy",
		packages: ["local-metrics", "local-metrics"],
		locator: {
			type: "pythonLocator",
			pythonLocator: {
				module: "metrics",
				name: "accuracy",
				condaPackageDependency: { packageName: "local-metrics", version: "1" },
			},
		},
		params: [],
	};
	const registered = await call(
		"POST",
		"/foundry-ml/api/evaluations/v1/registry/register-evaluator",
		{ objectiveRid, definition },
	);
	const id = registered.objectiveEvaluatorId;
	const base = `/foundry-ml/api/evaluations/v1/objective/${objectiveRid}/evaluators/${id}`;
	const latest = await call(
		"POST",
		"/foundry-ml/api/evaluations/v1/registry/latest-evaluators",
	);
	expect(latest.evaluators).toContainEqual(registered);
	expect(latest.evaluatorSpecs).toContainEqual(definition);
	const { packages } = await call(
		"GET",
		"/foundry-ml/api/evaluations/v1/registry/evaluation-packages",
	);
	expect(packages.filter((name: string) => name === "local-metrics")).toEqual([
		"local-metrics",
	]);
	expect(
		await call(
			"GET",
			`/foundry-ml/api/evaluations/v1/registry/objective/${objectiveRid}/evaluators/${id}/versions/1/spec`,
		),
	).toEqual(definition);
	const stored = await kvGet<{
		entries: Array<
			[
				string,
				{ objectiveRid: string; versions: Array<{ definition: unknown }> },
			]
		>;
	}>("foundryml-evaluation-config", "evaluators");
	expect(
		stored?.entries.find(([storedId]) => storedId === id)?.[1],
	).toMatchObject({ objectiveRid, versions: [{ definition }] });
	await call("POST", `${base}/versions`, {
		params: [{ name: "average", value: "macro" }],
		evaluatorUpgrade: { type: "python", python: { condaVersion: "2" } },
	});
	const newer = (
		await call("POST", `${prefix}/latest-evaluators`)
	).evaluators.find(
		(entry: { objectiveEvaluatorId: string }) =>
			entry.objectiveEvaluatorId === id,
	);
	expect(newer).toMatchObject({
		objectiveEvaluatorVersion: 2,
		definition: {
			locator: {
				pythonLocator: {
					name: "accuracy",
					condaPackageDependency: { packageName: "local-metrics", version: "2" },
				},
			},
			params: [{ name: "average", value: "macro" }],
		},
	});
	expect(
		await call(
			"GET",
			`${prefix}/objective/${objectiveRid}/evaluators/${id}/versions/2/spec`,
		),
	).toEqual(newer.definition);
	expect(
		await call(
			"GET",
			`/foundry-ml/api/evaluations/v1/registry/objective/${objectiveRid}/evaluators/${id}/versions/1/spec`,
		),
	).toEqual(definition);
	await call("PUT", `${base}/versions/2/archive`, {}, 204);
	const fallback = await call("POST", `${prefix}/latest-evaluators`);
	expect(
		fallback.evaluators.find(
			(entry: { objectiveEvaluatorId: string }) =>
				entry.objectiveEvaluatorId === id,
		),
	).toEqual(registered);
	expect(
		await call(
			"GET",
			`${prefix}/objective/${objectiveRid}/evaluators/${id}/versions/2/spec`,
		),
	).toEqual(newer.definition);
	await call("PUT", `${base}/versions/2/archive?archive=false`, {}, 204);
	expect(
		(await call("POST", `${prefix}/latest-evaluators`)).evaluators,
	).toContainEqual(newer);
	await call(
		"GET",
		`${prefix}/objective/${objectiveRid}/evaluators/${id}/versions/latest/spec`,
		undefined,
		400,
	);
	await call(
		"GET",
		`${prefix}/objective/${objectiveRid}/evaluators/missing/versions/1/spec`,
		undefined,
		404,
	);
	await call(
		"GET",
		`${prefix}/objective/other/evaluators/${id}/versions/1/spec`,
		undefined,
		404,
	);
	await call("PUT", `${base}/archive`, {}, 204);
	const archived = await call("POST", `${prefix}/latest-evaluators`);
	expect(
		archived.evaluators.some(
			(entry: { objectiveEvaluatorId: string }) =>
				entry.objectiveEvaluatorId === id,
		),
	).toBe(false);
	expect(archived.evaluatorSpecs).not.toContainEqual(newer.definition);
	expect(
		(await call("GET", `${prefix}/evaluation-packages`)).packages,
	).not.toContain("local-metrics");
});

test("registry rejects malformed registrations", async () => {
	await call(
		"POST",
		"/foundry-ml/api/evaluations/v1/registry/register-evaluator",
		{ definition: {} },
		400,
	);
	await call(
		"POST",
		"/foundry-ml/api/evaluations/v1/registry/register-evaluator",
		{ objectiveRid: "objective", definition: [] },
		400,
	);
});

test("registry hides evaluators on objectives the caller cannot read", async () => {
	const { resources } = await import("../lib/store");
	const { fallbackUser, userContext } = await import("../lib/current-user");
	const objectiveRid = `ri.foundry-ml.main.modeling-objective.${crypto.randomUUID()}`;
	resources.push({ rid: objectiveRid, name: "Restricted objective", type: "modeling-objective", parent: null, createdBy: "someone-else", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
	const prefix = "/foundry-ml/api/evaluations/v1/registry";
	const definition = { name: "secret-metric", packages: ["secret-package"] };
	const registered = await call("POST", `${prefix}/register-evaluator`, { objectiveRid, definition });
	const stored = resources.find((resource) => resource.rid === objectiveRid);
	if (stored) stored.markings = [`restricted-${crypto.randomUUID()}`];
	const reader = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false, roles: [] };
	await userContext.run(reader, async () => {
		const latest = await call("POST", `${prefix}/latest-evaluators`);
		expect(latest.evaluatorSpecs).not.toContainEqual(definition);
		expect((await call("GET", `${prefix}/evaluation-packages`)).packages).not.toContain("secret-package");
		await call("GET", `${prefix}/objective/${objectiveRid}/evaluators/${registered.objectiveEvaluatorId}/versions/1/spec`, undefined, 403);
		await call("POST", `${prefix}/register-evaluator`, { objectiveRid, definition }, 403);
		await call("GET", `/foundry-ml/api/evaluations/v1/objective/${objectiveRid}/evaluators`, undefined, 403);
	});
});
