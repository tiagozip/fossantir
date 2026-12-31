import { createHash } from "node:crypto";
import { kvGet, kvSet } from "../db";
import { invalidArgument } from "../lib/conjure";
import { json, type Service } from "../router";

type JsonObject = Record<string, unknown>;
const object = (value: unknown): value is JsonObject => value !== null && typeof value === "object" && !Array.isArray(value);

const plainCombination = (input: JsonObject, variant: JsonObject) =>
	Object.keys(input).length === 2 && Object.keys(variant).length === 1;

const normalize = (input: JsonObject): JsonObject => {
	const type = input.type;
	if (type !== "intersected" && type !== "unioned") return input;
	const variant = input[type];
	if (!object(variant) || !Array.isArray(variant.objectSets)) return input;
	const flattened = variant.objectSets.flatMap((child: unknown) => {
		if (!object(child)) return [child];
		const normalized = normalize(child);
		const nested = normalized[type];
		if (normalized.type === type && object(nested) && Array.isArray(nested.objectSets) && plainCombination(normalized, nested)) return nested.objectSets;
		return [normalized];
	});
	if (flattened.length === 1 && object(flattened[0]) && plainCombination(input, variant)) return flattened[0];
	return { ...input, [type]: { ...variant, objectSets: flattened } };
};

const service: Service = {
	name: "planning-object-set",
	prefix: "/object-set-service/api/plan/logical",
	async handle({ method, body }) {
		if (method !== "POST") return undefined;
		const request = await body();
		if (!object(request) || !object(request.objectSet)) return invalidArgument();
		const digest = createHash("sha256").update("logical-plan-v3:").update(JSON.stringify(request)).digest("hex");
		const cached = await kvGet<JsonObject>("object-set-plans", digest);
		if (cached) return json(cached);
		const response = {
			objectSets: [{ id: `object-set-${digest.slice(0, 16)}`, objectSet: normalize(request.objectSet) }],
			objectSetContext: request.objectSetContext ?? {},
		};
		await kvSet("object-set-plans", digest, response);
		return json(response);
	},
};

export default service;
