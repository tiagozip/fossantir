import { expect, test } from "bun:test";
import { conjureRequest } from "./helpers/conjure-request";

const complete = async (code: string, cursor: number) => {
	const response = await conjureRequest("POST", "/code-assist-proxy/api/code-completion", {
		userCode: { type: "raw", raw: { code, cursor, language: "PYTHON" } },
	});
	expect(response.status).toBe(200);
	return (await response.json()).completions;
};

test("inline completion uses declarations before the requested cursor and inserts only the suffix", async () => {
	const before = "def parcel_weight(): pass\nparcel_";
	const code = `${before}\ndef parcel_width(): pass\nparcel_wi`;
	expect(await complete(code, before.length)).toEqual(["weight"]);
	expect(await complete(code, code.length)).toEqual(["dth"]);
	const alternatives = "def zebra_count(): pass\ndef zebra_cost(): pass\nzebra_c";
	expect(await complete(alternatives, alternatives.length)).toEqual(["ost", "ount"]);
	const unmatched = "def zebra_count(): pass\nunknown_prefix";
	expect(await complete(unmatched, unmatched.length)).toEqual([]);
	const exact = "def zebra_count(): pass\nzebra_count";
	expect(await complete(exact, exact.length)).toEqual([]);
	const objectCursor = await conjureRequest("POST", "/code-assist-proxy/api/code-completion", {
		userCode: { type: "raw", raw: { code, cursor: { offset: before.length }, language: "PYTHON" } },
	});
	expect(objectCursor.status).toBe(200);
	expect((await objectCursor.json()).completions).toEqual(["weight"]);
	const javascript = "function calculate_total() {}\ncalculate_t";
	expect(await complete(javascript, javascript.length)).toEqual(["otal"]);
	const duplicate = "def shared_result(): pass\nshared_result = 1\ndef shared_result(): pass\nshared_r";
	expect(await complete(duplicate, duplicate.length)).toEqual(["esult"]);
	const legacy = await conjureRequest("POST", "/code-assist-proxy/api/code-completion", { code: javascript, cursor: javascript.length });
	expect(legacy.status).toBe(200);
	expect((await legacy.json()).completions).toEqual(["calculate_total"]);
});
