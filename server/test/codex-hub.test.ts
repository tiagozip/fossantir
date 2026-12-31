import { expect, test } from "bun:test";
import { convert } from "../lib/codex-units";
import type { Service } from "../router";
import codexHub, { codexHubProxy } from "../services/codex-hub";

const base = "/codex-hub/api";

const call = async (
	path: string,
	method = "GET",
	payload?: unknown,
): Promise<{ status: number; body: any }> => {
	const url = new URL(`http://localhost${base}${path}`);
	const response = await (codexHub as Service).handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`unhandled ${path}`);
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : undefined };
};

const dsl = (program: string, inputs = ["x"], returnType?: string) => ({
	type: "unparsedProgram",
	unparsedProgram: {
		program,
		typedInputs: inputs.map((name) => ({ name, type: "NUMBER" })),
		returnType,
	},
});

const instant = (ms: number) => ({
	epochSeconds: Math.floor(ms / 1000),
	offsetNanos: (ms % 1000) * 1e6,
});

test("units list names and describe units", async () => {
	const units = (await call("/v1/units/unit")).body;
	expect(units).toContain("meter");
	expect((await call("/v1/units/quantity")).body).toContain("length");
	const km = (await call("/v1/units/unit/km")).body;
	expect(km.name).toBe("kilometer");
	expect(km.alternateNames).toContain("km");
	expect((await call("/v1/units/unit/nonsense")).status).toBe(204);
	expect((await call("/v1/units/quantity/length")).body.units).toContain("foot");
});

test("unit conversions list convertible units only", async () => {
	const array = (await call("/v1/units/conversion/meter")).body;
	expect(array).toContain("foot");
	expect(array).not.toContain("kilogram");
	const v2 = (await call("/v1/units/conversionV2/celsius")).body;
	expect(Object.keys(v2)).toContain("fahrenheit");
	expect(v2.kelvin).toEqual({ factor: 1, offset: 273.15 });
	expect(convert(100, "celsius", "fahrenheit")).toBeCloseTo(212);
	const batch = (
		await call("/v1/units/batch/conversionV2", "POST", ["meter", "gram", "zz"])
	).body;
	expect(Object.keys(batch.meter)).toContain("inch");
	expect(Object.keys(batch.gram)).toContain("kilogram");
	expect(batch.zz).toEqual({});
});

test("computation configuration carries the linked object limit", async () => {
	const config = (await call("/v1/computation")).body;
	expect(config.emuConfiguration.linkedObjectLimit).toBeGreaterThan(0);
});

test("dsl check reports spans for invalid programs", async () => {
	const bad = (await call("/v1/dsl/check", "POST", dsl("x * (2 +"))).body;
	expect(bad.isValid).toBe(false);
	expect(bad.diagnostics[0].span.start).toBeGreaterThanOrEqual(0);
	const unknown = (await call("/v1/dsl/check", "POST", dsl("x + y"))).body;
	expect(unknown.diagnostics[0].message).toContain("'y'");
	const good = (await call("/v1/dsl/check", "POST", dsl("sqrt(x) + 1"))).body;
	expect(good).toEqual({ isValid: true, diagnostics: [] });
});

test("dsl check and compile accept a bare program request", async () => {
	const bare = { program: "x + 1", typedInputs: [{ name: "x", type: "NUMBER" }] };
	expect((await call("/v1/dsl/check", "POST", bare)).body.isValid).toBe(true);
	expect((await call("/v1/dsl/compile", "POST", bare)).body.type).toBe(
		"compiledProgram",
	);
	expect(
		(await call("/v1/dsl/check", "POST", { ...bare, program: "x +" })).body
			.isValid,
	).toBe(false);
});

test("dsl compile returns an ast and batches align with requests", async () => {
	const { body } = await call("/v1/dsl/batch/compile", "POST", [
		dsl("max(x, 3) * 2"),
		dsl("x +"),
	]);
	expect(body).toHaveLength(2);
	expect(body[0].type).toBe("compiledProgram");
	expect(body[0].compiledProgram.returnType).toBe("NUMBER");
	expect(body[0].compiledProgram.node.type).toBe("block");
	expect(body[1].type).toBe("diagnostics");
	const batch = (
		await call("/v1/dsl/batch/check", "POST", [dsl("x"), dsl("(")])
	).body;
	expect(batch.map((entry: any) => entry.isValid)).toEqual([true, false]);
});

test("dsl evaluate runs statements, conditions and nan inputs", async () => {
	const program =
		"var y = x * 2; if (y > 5) { return y } else { return 0 - y }";
	const { body } = await call("/v1/dsl/evaluate", "POST", {
		dslClosure: dsl(program),
		evaluations: [{ arguments: [1] }, { arguments: [4] }, { arguments: ["NaN"] }],
	});
	expect(body).toEqual({ type: "results", results: [-2, 8, "NaN"] });
	const ternary = (
		await call("/v1/dsl/evaluate", "POST", {
			dslClosure: dsl("x > 1 ? pow(x, 2) : -1"),
			evaluations: [{ arguments: [3] }, { arguments: [0] }],
		})
	).body;
	expect(ternary.results).toEqual([9, -1]);
	const diagnostics = (
		await call("/v1/dsl/batch/evaluate", "POST", [
			{ dslClosure: dsl("x +"), evaluations: [{ arguments: [1] }] },
		])
	).body;
	expect(diagnostics[0].type).toBe("diagnostics");
});

test("dsl time helpers use the evaluation time", async () => {
	const { body } = await call("/v1/dsl/evaluate", "POST", {
		dslClosure: dsl('millisecondsSince("1970-01-01T00:00:00Z")', []),
		evaluations: [{ arguments: [], time: instant(5000) }],
	});
	expect(body.results).toEqual([5000]);
});

const pointSet = (points: [number, number | string][], kind = "numeric") => ({
	identifier: { id: "point-set", namespace: "com.palantir.codex.core.v2" },
	children: [],
	parameterizedConfig: {
		type: kind,
		[kind]: {
			points: points.map(([t, value]) => ({ timestamp: instant(t), value })),
		},
	},
});

test("statistics summarizer computes buckets over a formula series", async () => {
	const formula = {
		identifier: { id: "dsl-formula", namespace: "com.palantir.codex.core" },
		children: [pointSet([[0, 1], [1000, 3], [2000, 5], [9000, 7]])],
		parameterizedConfig: {
			dslClosure: dsl("x * 10"),
			interpolation: [{ before: "NONE", after: "NONE", internal: "LINEAR" }],
		},
	};
	const { status, body } = await call("/v1/computation/blob", "POST", {
		identifier: { id: "statistics", namespace: "com.palantir.codex.core.v4" },
		children: [formula],
		parameterizedConfig: {
			startTimestamp: instant(0),
			endTimestamp: instant(10000),
			windowSize: { seconds: 5, subsecondNanos: 0 },
		},
	});
	expect(status).toBe(200);
	expect(body.buckets).toHaveLength(2);
	expect(body.buckets[0].count).toBe(3);
	expect(body.buckets[0].mean).toBe(30);
	expect(body.buckets[0]["largest-point"].value).toBe(50);
	expect(body.buckets[1]["earliest-point"].timestamp).toEqual(instant(9000));
});

test("time extent and unit conversion summarize point sets", async () => {
	const converted = {
		identifier: { id: "unit-conversion", namespace: "com.palantir.codex.core" },
		children: [pointSet([[1000, 0], [4000, 100]])],
		parameterizedConfig: { "unit-from": "celsius", "unit-to": "fahrenheit" },
	};
	const extent = (
		await call("/v1/computation/blob", "POST", {
			identifier: { id: "time-extent", namespace: "com.palantir.codex.core.v2" },
			children: [converted],
			parameterizedConfig: {},
		})
	).body;
	expect(extent.extent["earliest-timestamp"]).toEqual(instant(1000));
	expect(extent.extent["latest-timestamp"]).toEqual(instant(4000));
	const stats = (
		await call("/v1/computation/blob", "POST", {
			identifier: { id: "statistics", namespace: "com.palantir.codex.core.v4" },
			children: [converted],
			parameterizedConfig: {
				startTimestamp: instant(0),
				endTimestamp: instant(5000),
				windowSize: { seconds: 5, subsecondNanos: 0 },
			},
		})
	).body;
	expect(stats.buckets[0]["largest-point"].value).toBeCloseTo(212);
});

test("enum series fail numeric statistics and feed histograms", async () => {
	const series = pointSet([[0, "on"], [1000, "off"], [2000, "on"]], "enum");
	const config = {
		startTimestamp: instant(0),
		endTimestamp: instant(5000),
		windowSize: { seconds: 5, subsecondNanos: 0 },
	};
	const failed = await call("/v1/computation/blob", "POST", {
		identifier: { id: "statistics", namespace: "com.palantir.codex.core.v4" },
		children: [series],
		parameterizedConfig: config,
	});
	expect(failed.status).toBe(400);
	expect(failed.body.parameters.message).toMatch(/expected a numeric/);
	const histogram = (
		await call("/v1/computation/blob", "POST", {
			identifier: {
				id: "periodic-histogram",
				namespace: "com.palantir.codex.core.v2",
			},
			children: [series],
			parameterizedConfig: config,
		})
	).body;
	expect(histogram.values[0].value.values).toEqual({ on: 2, off: 1 });
});

test("non summarizer nodes report an unsupported computation", async () => {
	const { status, body } = await call("/v1/computation/blob", "POST", pointSet([]));
	expect(status).toBe(400);
	expect(body.errorName).toBe("HubComputationService:UnsupportedComputation");
});

test("templatize then compile round trips property nodes", async () => {
	const unresolved = {
		identifier: { id: "time-dependent-property", namespace: "com.palantir.codex.core.v2" },
		children: [],
		parameterizedConfig: { objectLocator: { a: 1 }, propertyTypeRid: "ri.p.1" },
	};
	const templatized = (
		await call("/templates/definition/templatize", "POST", {
			unresolvedNode: unresolved,
			parameterizeFrom: { objectTypeRid: "ri.ot.1" },
			options: { type: "templateToOriginalObject", templateToOriginalObject: {} },
		})
	).body.templatizedNode;
	expect(templatized.identifier.id).toBe("property-type");
	const sensor = (
		await call("/templates/definition/templatize", "POST", {
			unresolvedNode: unresolved,
			parameterizeFrom: { objectTypeRid: "ri.ot.1" },
			options: {
				type: "templateToSensorObject",
				templateToSensorObject: { sensorObjectTypeRid: "ri.ot.2" },
			},
		})
	).body.templatizedNode;
	expect(sensor.identifier.id).toBe("root-object-property");
	const rid = (await call("/templates", "POST", { objectTypeRid: "ri.ot.1" })).body;
	const registered = await call(`/templates/${rid}/versions/1.0.0`, "POST", {
		parameterizedNode: templatized,
		outputType: "NUMERIC",
	});
	expect(registered.status).toBe(204);
	const locator = { objectTypeId: "t", primaryKey: { id: "1" } };
	const compiled = (
		await call("/templates/compile/unresolved", "POST", {
			compileRequest: {
				templateDefinition: { type: "registered", registered: { rid, version: "1.0.0" } },
				objectSet: { type: "objectInstances", objectInstances: [locator] },
				objectTypeRid: "ri.ot.1",
			},
			expandNestedTemplates: false,
		})
	).body.compiledTemplates[0].compiledTemplate;
	expect(compiled.type).toBe("unresolvedNode");
	expect(compiled.unresolvedNode.parameterizedConfig).toEqual({
		objectLocator: { objectInstances: undefined, ...locator },
		propertyTypeRid: "ri.p.1",
	});
});

test("template storage routes read templates created through the hub", async () => {
	const rid = (
		await call("/template-storage/templates", "POST", { objectTypeRid: "ri.ot.9" })
	).body;
	expect(typeof rid).toBe("string");
	const info = (await call(`/template-storage/templates/${rid}`)).body;
	expect(info.templateRid).toBe(rid);
	expect(info.objectTypeRid).toBe("ri.ot.9");
	const batch = (
		await call("/template-storage/templates/batch", "POST", [rid, "ri.none"])
	).body;
	expect(Object.keys(batch)).toEqual([rid]);
	const missing = await call("/template-storage/templates/ri.none");
	expect(missing.status).toBe(404);
	expect(missing.body.errorName).toBe("TemplateService:TemplateNotFound");
	const deleted = await call(`/template-storage/delete/${rid}`, "DELETE");
	expect(deleted.status).toBe(204);
	expect((await call(`/template-storage/templates/${rid}`)).status).toBe(404);
});

test("the proxy prefix reaches the same handlers", async () => {
	const url = new URL(
		"http://localhost/opus-server/api/proxy/codex-hub/v1/units/unit",
	);
	const response = await (codexHubProxy as Service).handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => undefined,
	});
	expect(await response?.json()).toContain("meter");
});
