const { spawnSync } = require("node:child_process");
const { capToken } = require("../cap-token.cjs");

const [base, username, password] = process.argv.slice(2);
const objectRid = "ri.phonograph2-objects.main.object.customers.1";
const route = "/workspace/object-view";

const run = async () => {
	if (!process.env.SWEEP_LOG) throw new Error("set SWEEP_LOG to the local server log");
	const origin = new URL(base).origin;
	const login = await fetch(`${origin}/login/password`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ capToken: await capToken(origin), username, password }),
	});
	if (!login.ok) throw new Error(`login failed: ${login.status}`);
	const cookie = login.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
	const request = async (path, options = {}) => {
		const response = await fetch(`${origin}${path}`, {
			...options,
			headers: { cookie, origin, "content-type": "application/json" },
		});
		if (!response.ok) throw new Error(`${response.status}: ${await response.text()}`);
		return response.json();
	};
	const readName = async () => {
		const object = await request("/phonograph2/api/objects/types/customers/objects/1");
		const name = object.properties?.name?.string;
		if (typeof name !== "string" || !name) throw new Error("missing customer name");
		return name;
	};
	const apply = async (name) => {
		const result = await request("/actions/api/actionsV2", {
			method: "POST",
			body: JSON.stringify({
				actionTypeRid: "ri.actions.main.action-type.modify-customers",
				parameters: {
					"ri.actions.main.parameter.modify-customers.objectRid": objectRid,
					"ri.actions.main.parameter.modify-customers.name": name,
				},
			}),
		});
		if (result.outcome?.type !== "success") throw new Error(JSON.stringify(result));
		if (await readName() !== name) throw new Error("action edit did not read back");
	};
	const sweep = (name) => {
		const child = spawnSync(process.execPath, [
			"scripts/shells/sweep.cjs", origin, username, password, route,
		], { encoding: "utf8", env: process.env, timeout: 90000 });
		if (child.status !== 0) throw new Error(child.stderr || "sweep failed");
		const results = JSON.parse(child.stdout);
		for (const result of results) {
			if (result.errors.length || result.consoleErrors || result.chunk404 || result.stubs.length || result.failed.length)
				throw new Error(JSON.stringify(result));
		}
		const view = results.at(-1);
		if (!view.text.startsWith(`${name} Customer Actions More`) || view.rootHtml < 1000)
			throw new Error(`missing real object view: ${JSON.stringify(view)}`);
		return results;
	};
	const original = await readName();
	const baseline = sweep(original);
	const editedName = `Object view sweep ${crypto.randomUUID().slice(0, 8)}`;
	const edited = await (async () => {
		try {
			await apply(editedName);
			return sweep(editedName);
		} finally {
			await apply(original);
		}
	})();
	const restored = sweep(original);
	console.log(JSON.stringify({ baseline, edited, restored, actionEditsRender: true, originalNameRestored: true }, null, 2));
};

run().catch((error) => { console.error(error); process.exitCode = 1; });
