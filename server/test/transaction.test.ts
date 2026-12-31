import { expect, test } from "bun:test";
import { migrate, pg, transaction } from "../db";

const count = async (namespace: string) =>
	(
		await pg`select count(*)::int as n from kv where namespace = ${namespace}`
	)[0].n as number;

test("writes through pg inside transaction roll back together on a throw", async () => {
	await migrate();
	const namespace = `tx-${crypto.randomUUID()}`;
	await expect(
		transaction(async () => {
			await pg`insert into kv (namespace, key, value) values (${namespace}, 'a', '1'::jsonb)`;
			await pg`insert into kv (namespace, key, value) values (${namespace}, 'b', '2'::jsonb)`;
			throw new Error("stop");
		}),
	).rejects.toThrow("stop");
	expect(await count(namespace)).toBe(0);
});

test("a committed transaction keeps every row and returns the callback value", async () => {
	const namespace = `tx-${crypto.randomUUID()}`;
	const result = await transaction(async () => {
		await pg`insert into kv (namespace, key, value) values (${namespace}, 'a', '1'::jsonb)`;
		await pg`insert into kv (namespace, key, value) values (${namespace}, 'b', '2'::jsonb)`;
		return "done";
	});
	expect(result).toBe("done");
	expect(await count(namespace)).toBe(2);
});

test("nested transactions join the outer one and pg.begin inside reuses it", async () => {
	const namespace = `tx-${crypto.randomUUID()}`;
	await expect(
		transaction(async () => {
			await transaction(async () => {
				await pg`insert into kv (namespace, key, value) values (${namespace}, 'a', '1'::jsonb)`;
			});
			await pg.begin(async (tx) => {
				await tx`insert into kv (namespace, key, value) values (${namespace}, 'b', '2'::jsonb)`;
			});
			throw new Error("stop");
		}),
	).rejects.toThrow("stop");
	expect(await count(namespace)).toBe(0);
});

test("queries outside a transaction are unaffected by one running concurrently", async () => {
	const namespace = `tx-${crypto.randomUUID()}`;
	let release = () => {};
	const gate = new Promise<void>((resolve) => {
		release = resolve;
	});
	const inside = transaction(async () => {
		await pg`insert into kv (namespace, key, value) values (${namespace}, 'a', '1'::jsonb)`;
		await gate;
		throw new Error("stop");
	});
	await Bun.sleep(50);
	expect(await count(namespace)).toBe(0);
	await pg`insert into kv (namespace, key, value) values (${`${namespace}-out`}, 'z', '1'::jsonb)`;
	release();
	await expect(inside).rejects.toThrow("stop");
	expect(await count(`${namespace}-out`)).toBe(1);
});
