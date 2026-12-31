import { expect, test } from "bun:test";
import contracts from "../services/function-contracts";
import { getFunctionSpec, registerSourceFunction } from "../services/function-registry";

const request = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, { method, body: value === undefined ? undefined : JSON.stringify(value) });
	const response = await contracts.handle({ req, url, path, method, body: async () => value });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	const text = await response.text();
	return { status: response.status, value: text ? JSON.parse(text) : undefined };
};

test("function contracts persist metadata and immutable versioned specs and validate implementations", async () => {
	const apiName = `test${crypto.randomUUID().replaceAll("-", "")}`;
	const created = await request("POST", "/ai-fde/api/contracts", { apiName, displayName: "Before", serviceProvided: true });
	expect(created.status).toBe(200);
	const rid = created.value.contractRid;
	expect((await request("POST", "/ai-fde/api/contracts", { apiName })).status).toBe(409);
	const functionResult = registerSourceFunction({ displayName: "Contract implementation", source: "export function run() { return 1; }", output: { type: "double", double: {} } });
	if (!("functionRid" in functionResult)) throw new Error("registration failed");
	const fn = getFunctionSpec(functionResult.functionRid, functionResult.functionVersion);
	if (!fn) throw new Error("missing function spec");
	const definition = { inputs: fn.inputs, output: fn.output };
	expect((await request("POST", `/ai-fde/api/contracts/${rid}/specs`, { version: "1.0.0", spec: definition })).status).toBe(200);
	expect((await request("POST", `/ai-fde/api/contracts/${rid}/specs`, { version: "1.0.0", spec: definition })).status).toBe(409);
	expect((await request("POST", `/ai-fde/api/contracts/${rid}/specs`, { version: "2.0.0", spec: { inputs: [], output: { type: "string" } } })).status).toBe(200);
	const read = await request("GET", `/ai-fde/api/contracts/${rid}/contract/1.0.0`);
	expect(read.value.spec).toEqual(definition);
	expect((await request("POST", `/ai-fde/api/contracts/${rid}/versions`, {})).value.versions).toEqual(["2.0.0", "1.0.0"]);
	expect((await request("POST", `/ai-fde/api/contracts/${rid}/versions`, { range: "^1.0.0" })).value.versions).toEqual(["1.0.0"]);
	expect((await request("PUT", `/ai-fde/api/contracts/${rid}/metadata/update`, { displayName: "After" })).status).toBe(200);
	expect((await request("GET", `/ai-fde/api/contracts/${apiName}/metadata/by-api-name`)).value.metadata.displayName).toBe("After");
	expect((await request("PUT", "/ai-fde/api/contracts/batch/metadata/update", { updates: { [rid]: { description: "batch edited" } } })).status).toBe(200);
	const batch = await request("POST", "/ai-fde/api/contracts/batch/metadata", { contractRids: [rid, "missing"] });
	expect(batch.value.metadata[rid].description).toBe("batch edited");
	expect(batch.value.metadata.missing).toBeUndefined();
	const specs = await request("POST", "/ai-fde/api/contracts/batch/specs", { requests: [{ contractRid: rid, version: "1.0.0" }, { contractRid: rid, version: "9.0.0" }] });
	expect(specs.value.results[0].spec).toEqual(definition);
	expect(specs.value.results[1].spec).toBeNull();
	const validation = await request("POST", "/ai-fde/api/contracts/batch/validate-implementation", { requests: ["1.0.0", "2.0.0"].map((version) => ({ contractRid: rid, version, functionRid: functionResult.functionRid, functionVersion: functionResult.functionVersion })) });
	expect(validation.value.results.map((result: { valid: boolean }) => result.valid)).toEqual([true, false]);
	const provided = await request("GET", "/ai-fde/api/contracts/service-provided");
	expect(provided.value.contracts.some((item: { rid: string }) => item.rid === rid)).toBe(true);
	expect((await request("GET", `/ai-fde/api/contracts/${rid}/contract/9.0.0`)).status).toBe(404);
});
