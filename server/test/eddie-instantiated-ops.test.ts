import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);

const call = async (path: string, payload: unknown) => {
	const url = new URL(`http://localhost/eddie/api${path}`);
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(payload),
	});
	const response = await dispatch(req, url, url.pathname);
	if (!response) throw new Error(`Unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

const pipeline = { transforms: [{ id: "input", transformId: "rename", arguments: { input: { type: "dataset", dataset: { rid: "missing" } } } }], targets: [] };

test("instantiated checks validate the requested graph", async () => {
	for (const path of ["/instantiated-transforms/check", "/instantiated-transforms/check-v2", "/instantiated-transforms/check-buildable-v2", "/instantiated-transforms/check-buildable-v3"]) {
		const result = await call(path, { pipeline });
		expect(result.result.type).toBe("error");
		expect(result.result.error.transforms.input.type).toBe("error");
		const empty = await call(path, { pipeline: { transforms: [] } });
		expect(empty.result.type).toBe("success");
	}
});

test("testable checks use each test's own schema", async () => {
	for (const path of ["/instantiated-transforms/check-testable", "/instantiated-transforms/check-testable-compacted"]) {
		const result = await call(path, { pipeline, tests: [{ id: "sample" }] });
		expect(result.result[0].testId).toBe("sample");
		expect(result.result[0].result.type).toBe("error");
		const empty = await call(path, { pipeline: { transforms: [] }, tests: [{ id: "sample" }] });
		expect(empty.result[0].result.type).toBe("success");
	}
});

test("metadata expression selects columns by their names", async () => {
	const path = "/instantiated-transforms/columns-matching-metadata-expression";
	const base = { schema: [{ name: "alpha" }, { name: "beta" }, { name: "alphabet" }] };
	const condition = (value: string) => ({ type: "columnExpression", columnExpression: { expressionId: "columnNameStartsWith", arguments: { prefix: { type: "literal", literal: { type: "string", string: { value } } } } } });
	const first = await call(path, { metadataExpression: condition("alp"), ...base });
	const second = await call(path, { metadataExpression: condition("bet"), ...base });
	expect(first.success.columns).toEqual(["alpha", "alphabet"]);
	expect(second.success.columns).toEqual(["beta"]);
	expect((await call(path, { metadataExpression: condition("absent"), ...base })).success.columns).toEqual([]);
	const either = { type: "columnExpression", columnExpression: {
		expressionId: "or", arguments: { left: condition("alp"), right: condition("bet") },
	} };
	expect((await call(path, { metadataExpression: either, ...base })).success.columns).toEqual(["alpha", "beta", "alphabet"]);
	const negated = { type: "columnExpression", columnExpression: {
		expressionId: "not", arguments: { condition: condition("alp") },
	} };
	expect((await call(path, { metadataExpression: negated, ...base })).success.columns).toEqual(["beta"]);
});

test("transform expansion substitutes arguments into a composite definition", async () => {
	const result = await call("/instantiated-transforms/expand-transform", {
		transform: {
			id: "outer",
			transformId: "custom",
			arguments: { source: { type: "dataset", dataset: { rid: "dataset-a" } } },
		},
		definition: {
			id: "custom",
			outputs: { result: { type: "parameter", parameter: { id: "source" } } },
			transforms: [
				{
					id: "inner",
					transformId: "rename",
					arguments: {
						input: { type: "argument", argument: { id: "source" } },
					},
				},
			],
		},
	});
	expect(result.type).toBe("success");
	expect(result.success.transforms[0].arguments.input.dataset.rid).toBe("dataset-a");
	expect(result.success.outputs.result).toEqual({ type: "dataset", dataset: { rid: "dataset-a" } });
	const changed = await call("/instantiated-transforms/expand-transform", {
		transform: {
			transformId: "custom",
			arguments: { source: { type: "dataset", dataset: { rid: "dataset-b" } } },
		},
		definition: {
			id: "custom",
			transforms: [{ id: "inner", arguments: { input: { type: "argument", argument: { id: "source" } } } }],
		},
	});
	expect(changed.success.transforms[0].arguments.input.dataset.rid).toBe("dataset-b");
	const selected = await call("/instantiated-transforms/expand-transform", {
		transform: { transformId: "selected", arguments: { source: { type: "dataset", dataset: { rid: "dataset-c" } } } },
		definitions: [
			{ id: "other", transforms: [{ id: "wrong" }] },
			{ id: "selected", transforms: [{ id: "right", arguments: { inputs: [{ type: "parameter", parameter: { id: "source" } }] } }] },
		],
	});
	expect(selected.success.transforms[0].id).toBe("right");
	expect(selected.success.transforms[0].arguments.inputs[0].dataset.rid).toBe("dataset-c");
	const missing = await call("/instantiated-transforms/expand-transform", { transform: { transformId: "no-such-transform" } });
	expect(missing.type).toBe("error");
	expect(missing.error.errors[0].transformNotFound.transformId).toBe("no-such-transform");
});

test("expression output type infers literal and column types", async () => {
	const path = "/instantiated-transforms/expression-output-type";
	const first = await call(path, { expression: { type: "literal", literal: { type: "integer", integer: { value: 42 } } } });
	const second = await call(path, { expression: { type: "column", column: { columnName: "price" } }, inputSchema: [{ name: "price", type: "double" }] });
	expect(first.success.outputType.types[0].physicalType.type).toBe("integer");
	expect(second.success.outputType.types[0].physicalType.type).toBe("double");
	const missing = await call(path, {
		expression: { type: "column", column: { columnName: "missing" } },
		inputSchema: [{ name: "price", type: "double" }],
	});
	expect(missing.type).toBe("error");
	expect(missing.error.errors[0].generic.message).toContain("missing");
});

test("batch expression output type computes each requested expression", async () => {
	const result = await call("/instantiated-transforms/expression-output-type-batch", { requests: { left: { expression: 3 }, right: { expression: true } } });
	expect(result.results.left.success.outputType.types[0].physicalType.type).toBe("integer");
	expect(result.results.right.success.outputType.types[0].physicalType.type).toBe("boolean");
	const changed = await call("/instantiated-transforms/expression-output-type-batch", { requests: { left: { expression: "hello" }, right: { expression: true } } });
	expect(changed.results.left.success.outputType.types[0].physicalType.type).toBe("string");
	const mixed = await call("/instantiated-transforms/expression-output-type-batch", {
		requests: {
			valid: { expression: { type: "column", column: { columnName: "price" } }, inputSchema: [{ name: "price", type: "double" }] },
			invalid: { expression: { type: "column", column: { columnName: "missing" } }, inputSchema: [] },
		},
	});
	expect(mixed.results.valid.success.outputType.types[0].physicalType.type).toBe("double");
	expect(mixed.results.invalid.type).toBe("error");
	expect(mixed.results.invalid.error.errors[0].generic.message).toContain("missing");
});
