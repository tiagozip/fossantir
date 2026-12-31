import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import svc from "../services/magritte-coordinator";

const prefix = "/magritte-coordinator/api";

const call = (method: string, path: string, payload?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	return svc.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
};

const member = {
	id: crypto.randomUUID(),
	username: "runner-member",
	displayName: "Runner member",
	email: "",
	isAdmin: false,
	roles: [],
};

test("only admins configure extract runners that resolve instance secrets", async () => {
	const rid = `ri.magritte.main.extract.authz-${crypto.randomUUID()}`;
	const runner = {
		kind: "postgres",
		config: { connectionString: "env:FOSSANTIR_PG", query: "select 1 as one" },
	};
	const refused = await userContext.run(member, () => call("POST", `/extract-store/extract/${rid}/runner`, runner));
	expect(refused?.status).toBe(403);
	const missing = await userContext.run(member, () => call("POST", `/extract-store/extract/${rid}/run`, { wait: true }));
	expect(missing?.status).toBe(404);
	const configured = await userContext.run(fallbackUser, () =>
		call("POST", `/extract-store/extract/${rid}/runner`, { kind: "inline-rows", config: { rows: [{ id: 1 }] } }),
	);
	expect(configured?.status).toBe(200);
	const read = await userContext.run(member, () => call("GET", `/extract-store/extract/${rid}/runner`));
	expect(read?.status).toBe(403);
	const overwrite = await userContext.run(member, () => call("POST", `/extract-store/extract/${rid}/runner`, runner));
	expect(overwrite?.status).toBe(403);
	const admin = await userContext.run(fallbackUser, () => call("GET", `/extract-store/extract/${rid}/runner`));
	if (!admin) throw new Error("unhandled runner lookup");
	expect((await admin.json()).kind).toBe("inline-rows");
});
