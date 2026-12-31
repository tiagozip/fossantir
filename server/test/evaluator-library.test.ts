import { expect, test } from "bun:test";
import { loadServices } from "../router";
import { as, call } from "./sec-svc-21-helpers";

test("evaluators configured on an objective are not offered as evaluation libraries", async () => {
	await loadServices();
	const admin = as(`evaluator-admin-${crypto.randomUUID()}`, true);
	const base = "/foundry-ml/api/evaluations/v1";
	const objectiveRid = `objective-${crypto.randomUUID()}`;
	const name = `metric-${crypto.randomUUID()}`;
	const locator = { type: "python", pythonLocator: { name, module: "metrics", repositoryRid: "repository", condaPackageDependency: { packageName: "metrics", version: "1.0.0" } } };
	const spec = { evaluatorName: name, locator, params: [], packages: [name] };
	const registered = await call(admin, "POST", `${base}/registry/register-evaluator`, { objectiveRid, definition: spec });
	expect(registered.status).toBe(200);
	const request = { locator: { type: "python", pythonLocator: { name, module: "metrics", condaPackageDependencyRequest: { condaPackageName: "metrics", version: "1.0.0" } } }, params: [] };
	const configured = await call(admin, "POST", `${base}/objective/${objectiveRid}/evaluators`, request);
	expect(configured.status).toBe(200);
	const latest = await (await call(admin, "POST", `${base}/registry/latest-evaluators`)).json();
	const named = latest.evaluatorSpecs.filter((entry: typeof spec) => entry.locator?.pythonLocator?.name === name);
	expect(named).toEqual([spec]);
	const { objectiveEvaluators: evaluators } = await (await call(admin, "GET", `${base}/objective/${objectiveRid}/evaluators`)).json();
	expect(evaluators).toHaveLength(2);
});
