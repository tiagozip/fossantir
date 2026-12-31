import { WRITE } from "../lib/access";
import { invalidArgument, permissionDenied, resourceNotFound } from "../lib/conjure";
import { json, type Service } from "../router";
import { canAccessObjectiveEvaluators, evaluatorVersionOf, latestActiveEvaluators, registerEvaluator } from "./foundryml-evaluation-config";

const prefix = "/foundry-ml/api/evaluations/v1/registry";

type Definition = { packages?: string[] };

export default {
	name: "evaluator-registry",
	prefix,
	async handle({ method, path, body }) {
		const relative = path.slice(prefix.length);
		if (method === "POST" && relative === "/register-evaluator") {
			const input = await body();
			if (typeof input?.objectiveRid !== "string" || !input.objectiveRid || !input.definition || typeof input.definition !== "object" || Array.isArray(input.definition)) return invalidArgument();
			if (!(await canAccessObjectiveEvaluators(input.objectiveRid, WRITE))) return permissionDenied();
			return json(await registerEvaluator(input.objectiveRid, input.definition));
		}
		if (method === "POST" && relative === "/latest-evaluators") {
			const evaluators = await latestActiveEvaluators();
			return json({ evaluators, evaluatorSpecs: evaluators.map((evaluator) => evaluator.definition) });
		}
		if (method !== "GET") return undefined;
		if (relative === "/evaluation-packages") {
			const packages = (await latestActiveEvaluators()).flatMap(({ definition }) => {
				const names = (definition as Definition | null)?.packages;
				return Array.isArray(names) ? names.filter((name) => typeof name === "string") : [];
			});
			return json({ packages: [...new Set(packages)].sort() });
		}
		const match = /^\/objective\/([^/]+)\/evaluators\/([^/]+)\/versions\/([^/]+)\/spec$/.exec(relative);
		if (!match) return undefined;
		const [, objective, id, version] = match;
		const versionId = Number(version);
		if (!Number.isSafeInteger(versionId) || versionId < 1) return invalidArgument();
		const rid = decodeURIComponent(objective);
		if (!(await canAccessObjectiveEvaluators(rid))) return permissionDenied();
		const spec = evaluatorVersionOf(rid, decodeURIComponent(id), versionId);
		return spec ? json(spec.definition) : resourceNotFound(undefined, { objectiveEvaluatorId: id });
	},
} satisfies Service;
