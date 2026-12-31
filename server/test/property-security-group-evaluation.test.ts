import { expect, test } from "bun:test";
import { setUserFacts } from "../lib/rlp-eval";
import { aiFdeEvaluation, ontologyEvaluation } from "../services/property-security-group-evaluation";

const call = async (svc: typeof ontologyEvaluation, path: string, payload: unknown) => {
	const url = new URL(path, "http://localhost");
	const response = await svc.handle({ path: url.pathname, method: "POST", url, req: new Request(url, { method: "POST" }), body: async () => payload });
	expect(response?.status).toBe(200);
	return response?.json();
};

const prop = (value: string | string[]) => ({
	type: "viewable",
	viewable: {
		type: "propertyValueUsableInGps",
		propertyValueUsableInGps: Array.isArray(value) ? { type: "strings", strings: value } : { type: "string", string: value },
	},
});

test("evaluates mandatory, granular, and indeterminate property security groups on eval and evalV2", async () => {
	const userId = `psg-user-${crypto.randomUUID()}`;
	setUserFacts(userId, { markings: ["m-clearance"], attributes: { region: ["EU"] } });
	const request = {
		userId,
		objectTypeRid: "ri.ontology.main.object-type.flight",
		psgConfiguration: [
			{ id: { idInRequest: "mandatory-ok", type: "idInRequest" }, properties: ["id"], security: { type: "mandatoryOnly", mandatoryOnly: { policy: { markings: ["m-clearance"], assumedMarkings: [] } } } },
			{ id: { idInRequest: "mandatory-fail", type: "idInRequest" }, properties: ["secret"], security: { type: "mandatoryOnly", mandatoryOnly: { policy: { markings: ["m-top-secret"], assumedMarkings: [] } } } },
			{ id: { idInRequest: "granular-region", type: "idInRequest" }, properties: ["region"], security: { type: "granular", granular: { viewPolicy: { additionalMandatory: { markings: [], assumedMarkings: [] }, granularPolicyCondition: { type: "comparison", comparison: { operator: "INTERSECTS", left: { type: "property", property: "region" }, right: { type: "userProperty", userProperty: { type: "userAttributes", userAttributes: { attributeKey: "region" } } } } } } } } },
			{ id: { idInRequest: "granular-missing", type: "idInRequest" }, properties: ["notes"], security: { type: "granular", granular: { viewPolicy: { additionalMandatory: { markings: [], assumedMarkings: [] }, granularPolicyCondition: { type: "comparison", comparison: { operator: "EQUAL", left: { type: "property", property: "notes" }, right: { type: "constant", constant: { type: "string", string: "open" } } } } } } } },
		],
		objectInstances: [
			{ id: { uuid: "eu-row", type: "uuid" }, propertyValues: { region: prop("EU"), notes: { type: "viewable", viewable: { type: "propertyValueUnusableInGps", propertyValueUnusableInGps: {} } } } },
			{ id: { uuid: "us-row", type: "uuid" }, propertyValues: { region: prop("US") } },
		],
	};
	for (const [svc, path] of [[ontologyEvaluation, "/ontology-metadata/api/psg-evaluation/eval"], [ontologyEvaluation, "/ontology-metadata/api/psg-evaluation/evalV2"], [aiFdeEvaluation, "/ai-fde/api/psg-evaluation/eval"], [aiFdeEvaluation, "/ai-fde/api/psg-evaluation/evalV2"]] as const) {
		const res = await call(svc, path, request);
		expect(res.results.map((r: any) => r.psgEvaluationResults.map((p: any) => p.evaluationResult.type))).toEqual([
			["success", "failure", "success", "indeterminate"],
			["success", "failure", "failure", "indeterminate"],
		]);
		expect(res.results[0].psgEvaluationResults[1].evaluationResult.failure.error.type).toBe("mandatoryPolicyNotPassed");
		expect(res.results[1].psgEvaluationResults[2].evaluationResult.failure.error.type).toBe("granularPolicyNotPassed");
		const changed = await call(svc, path, { ...request, userId: "unprivileged-psg-user", objectInstances: [{ ...request.objectInstances[0], propertyValues: { region: prop("US"), notes: prop("open") } }] });
		expect(changed.results[0].psgEvaluationResults.map((p: any) => p.evaluationResult.type)).toEqual(["failure", "failure", "failure", "success"]);
	}
});
