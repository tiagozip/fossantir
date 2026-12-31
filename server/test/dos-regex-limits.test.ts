import { expect, test } from "bun:test";
import { userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

await loadServices();

const attacker = {
	id: "22222222-3333-4444-5555-666666666666",
	username: "attacker",
	displayName: "Attacker",
	email: "attacker@example.com",
	isAdmin: false,
};

const call = async (path: string, value: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(value),
	});
	const response = await userContext.run(attacker, () => dispatch(req, url, url.pathname));
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

test("contour macro search refuses to run a catastrophic user regex against stored names", async () => {
	for (let i = 0; i < 25; i++)
		await call("/contour/api/macros/v3/create", {
			macroName: `${"a".repeat(40)}!`,
		});
	const started = Date.now();
	const response = await call("/contour/api/macros/v3/search", {
		type: "name",
		regex: "^(a+)+$",
	});
	const elapsed = Date.now() - started;
	expect(response.status).toBe(200);
	expect(Array.isArray(await response.json())).toBe(true);
	expect(elapsed).toBeLessThan(1000);
});

test("a safe anchored regex still matches the macro name", async () => {
	const name = `safe-${crypto.randomUUID()}`;
	await call("/contour/api/macros/v3/create", { macroName: name });
	const response = await call("/contour/api/macros/v3/search", {
		type: "name",
		regex: `^${name}$`,
	});
	const matches = (await response.json()) as { name: string }[];
	expect(matches.some((macro) => macro.name === name)).toBe(true);
});
