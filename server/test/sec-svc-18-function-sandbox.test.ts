import { expect, test } from "bun:test";
import { runFunction } from "../lib/function-runtime";

const run = (source: string) =>
	runFunction({ source, signature: { inputs: [] }, input: {}, timeoutMs: 8000 });

const probes: Record<string, string> = {
	"Bun by computed name": `export default () => typeof globalThis["B"+"un"]`,
	"Bun spawn": `export default () => globalThis["B"+"un"].spawnSync(["id"]).stdout.toString()`,
	"Bun through the global constructor": `export default () => typeof this.constructor.constructor("return typeof Bun")()`,
	"process through Function": `export default () => new Function("return typeof pro" + "cess")()`,
	"host function constructor through ctx": `export default (ctx) => ctx.objects.page.constructor("return typeof Bun")()`,
	"host function constructor through a log": `export default (ctx) => ctx.log.constructor("return typeof Bun")()`,
	"indirect eval": `export default () => (0, eval)("typeof Bun")`,
};

for (const [name, source] of Object.entries(probes))
	test(`a function cannot reach the host: ${name}`, async () => {
		const result = await run(source);
		if (!result.ok) return;
		expect(result.value).toBe("undefined");
	});

test("a function still computes and logs", async () => {
	const result = await runFunction({
		source: `export default (a: number, b: number, ctx: any) => { console.log("sum", a + b); return a + b; }`,
		signature: {
			inputs: [
				{ name: "a", dataType: { type: "double", double: {} } },
				{ name: "b", dataType: { type: "double", double: {} } },
			],
			output: { type: "double", double: {} },
		},
		input: { a: 1, b: 2 },
	});
	expect(result).toMatchObject({ ok: true, value: 3 });
	expect(result.logs[0].message).toBe("sum 3");
});
