import { objectSetDefinitionOf } from "./object-set-service";
import { type Ctx, json, type Service } from "../router";

const prefix = "/object-sentinel/api";
const issue = (location: string, reason: string) => ({
	location: { type: location, [location]: {} },
	error: { type: "invalidConfiguration", invalidConfiguration: { reason } },
});

export default {
	name: "time-series-alert-validation",
	prefix,
	async handle({ path, body, method }: Ctx) {
		if (method !== "POST" || !/^\/time-series\/alert\/v0\/validate(?:\/v[23])?$/.test(path.slice(prefix.length))) return undefined;
		const request = await body();
		const definition = request?.templateDefinition?.inline ?? request?.logic ?? request;
		const logic = definition?.timeSeries ?? definition;
		const condition = logic?.condition;
		const errors = [];
		if (request?.alertType && !["BATCH", "STREAMING"].includes(request.alertType))
			errors.push(issue("metadata", "unsupported alert type"));
		if (typeof logic?.objectSetRid !== "string" || !objectSetDefinitionOf(logic.objectSetRid))
			errors.push(issue("metadata", "an existing object set is required"));
		if (condition?.type === "absence") {
			if (!Number.isFinite(condition.durationMs) || condition.durationMs <= 0)
				errors.push(issue("condition", "absence duration must be positive"));
		} else if (["threshold", "rateOfChange", "rollingAverage"].includes(condition?.type)) {
			if (!["ABOVE", "BELOW"].includes(condition.operator) || !Number.isFinite(condition.value))
				errors.push(issue("condition", "a finite threshold and ABOVE or BELOW operator are required"));
			if (condition.type !== "threshold" && (!Number.isFinite(condition.windowMs) || condition.windowMs <= 0))
				errors.push(issue("condition", "window must be positive"));
		} else {
			errors.push(issue("condition", "unsupported time series condition"));
		}
		return json(errors.length ? { type: "errors", errors } : { type: "success", success: {} });
	},
} satisfies Service;
