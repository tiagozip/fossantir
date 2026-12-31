import { beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { migrate } from "../db";
import { recordsNow, warmRecords } from "../lib/dataset-records";
import { modifyOntology } from "../lib/ontology-changes";
import { registerExtraSeed } from "../lib/seed-extra";
import actionsService from "../services/actions";
import { registerSourceFunction } from "../services/function-registry";
import { settleActionWrites } from "../services/objects-writeback";

type Obj = Record<string, unknown>;

registerExtraSeed();

const suffix = randomUUID().slice(0, 6);
const airportsRid = "ri.foundry.main.dataset.airports";
const apiName = `fn-probe-${suffix}`;
let actionTypeRid = "";
let failingRid = "";

const call = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await actionsService.handle({
		path,
		url,
		method: "POST",
		req: new Request(url, { method: "POST" }),
		body: async () => body,
	});
	if (!response) throw new Error(`no response for ${path}`);
	return { status: response.status, data: (await response.json()) as Obj };
};

const stringType = { type: "string", string: {} };

const register = (source: string) => {
	const result = registerSourceFunction({
		displayName: `fn ${suffix}`,
		source,
		inputs: [
			{ name: "code", dataType: stringType },
			{ name: "city", dataType: stringType },
		],
	});
	if ("error" in result) throw new Error(String(result.error));
	return result;
};

const actionType = (key: string, fn: { functionRid: string; functionVersion: string }) => ({
	apiName: `${apiName}-${key}`,
	logic: {
		rules: [
			{
				type: "functionRule",
				functionRule: {
					...fn,
					functionInputValues: {
						code: { type: "parameterId", parameterId: "code" },
						city: { type: "parameterId", parameterId: "city" },
					},
				},
			},
		],
	},
	parameters: { code: { type: stringType }, city: { type: stringType } },
});

const param = (key: string, id: string) =>
	`ri.actions.main.parameter.${apiName}-${key}.${id}`;

beforeAll(async () => {
	await migrate();
	const good = register(
		"export default (code: string, city: string) => [{ type: 'create', objectTypeId: 'airports', primaryKey: code, properties: { city: city.toUpperCase() } }, { type: 'create', objectTypeId: 'airports', primaryKey: `${code}2`, properties: { city } }]",
	);
	const bad = register("export default (code: string) => { throw new Error(`nope ${code}`) }");
	const created = await modifyOntology({
		actionTypesToCreate: { good: actionType("good", good), bad: actionType("bad", bad) },
	});
	actionTypeRid = created.createdActionTypeRids.good as string;
	failingRid = created.createdActionTypeRids.bad as string;
});

const airport = async (code: string) => {
	await warmRecords(airportsRid);
	return (recordsNow(airportsRid) as Obj[]).find((row) => row.code === code);
};

test("a function rule action writes the edits the function returns and reverts them", async () => {
	const code = `F${suffix}`.toUpperCase();
	const applied = await call("/actions/api/actions", {
		actionTypeRid,
		parameters: { [param("good", "code")]: code, [param("good", "city")]: "lisbon" },
	});
	expect(applied.status).toBe(200);
	await settleActionWrites();
	expect((await airport(code))?.city).toBe("LISBON");
	expect((await airport(`${code}2`))?.city).toBe("lisbon");
	const reverted = await call("/actions/api/actions/revert", {
		actionRid: applied.data.actionRid,
	});
	expect(reverted.data.type).toBe("success");
	expect(await airport(code)).toBeUndefined();
	expect(await airport(`${code}2`)).toBeUndefined();
	await settleActionWrites();
});

test("a function that throws fails the action without writing", async () => {
	const code = `G${suffix}`.toUpperCase();
	const applied = await call("/actions/api/actions", {
		actionTypeRid: failingRid,
		parameters: { [param("bad", "code")]: code, [param("bad", "city")]: "porto" },
	});
	expect(applied.status).toBe(400);
	expect(applied.data.errorName).toBe("Actions:FunctionExecutionRuntimeError");
	expect(String((applied.data.parameters as Obj).message)).toContain("nope");
	expect(await airport(code)).toBeUndefined();
});
