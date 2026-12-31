import { expect, test } from "bun:test";
import objectSets from "../services/object-set-service";
import validation from "../services/time-series-alert-validation";
import type { Service } from "../router";

const call = async (service: Service, path: string, input: unknown) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method: "POST", body: async () => input });
	if (!response) throw new Error(`unhandled ${path}`);
	return response.json();
};

test("alert validation checks object sets, conditions and rolling windows across versions", async () => {
	const set = await call(objectSets, "/objectSets/temporary", { objectSet: { type: "base", base: { objectTypeId: "flights" } } });
	const logic = { objectSetRid: set.objectSetRid, condition: { type: "threshold", operator: "ABOVE", value: 5 } };
	for (const path of ["/time-series/alert/v0/validate", "/time-series/alert/v0/validate/v2", "/time-series/alert/v0/validate/v3"]) {
		expect((await call(validation, path, { alertType: "STREAMING", templateDefinition: { type: "inline", inline: logic } })).type).toBe("success");
		const bad = await call(validation, path, { templateDefinition: { type: "inline", inline: { ...logic, condition: { type: "rollingAverage", operator: "ABOVE", value: 5, windowMs: -1 } } } });
		expect(bad.type).toBe("errors");
		expect(bad.errors[0].error.invalidConfiguration.reason).toContain("window");
	}
});
