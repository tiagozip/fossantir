import { expect, test } from "bun:test";
import { type CurrentUser, userContext } from "../lib/current-user";
import aipAssist from "../services/aip-assist";

const as = (user: CurrentUser) => <T>(run: () => Promise<T>) => userContext.run(user, run);

const person = (username: string, isAdmin = false): CurrentUser => ({
	id: crypto.randomUUID(),
	username,
	displayName: username,
	email: `${username}@example.com`,
	isAdmin,
});

const call = async (method: string, suffix: string, value: unknown = {}) => {
	const url = new URL(`http://localhost/aip-assist/api${suffix}`);
	const response = await aipAssist.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => value,
	});
	if (!response) throw new Error(`unhandled ${method} ${suffix}`);
	const text = await response.text();
	return { status: response.status, body: text.startsWith("{") ? JSON.parse(text) : undefined };
};

test("refuse another user's aip assist documentation", async () => {
	const owner = person("doc-owner");
	const stranger = person("doc-stranger");
	const source = `ri.notepad.main.notepad.${crypto.randomUUID()}`;
	const created = await as(owner)(() =>
		call("POST", "/documentation/create", {
			name: "Private runbook",
			source: { type: "notepad", notepad: { notepadRid: source } },
		}),
	);
	expect(created.status).toBe(200);
	const rid = created.body.documentationRid as string;
	await as(owner)(() => call("PUT", `/documentation/${rid}/document/keys`, { text: "deploy key hunter2" }));

	const read = await as(stranger)(() => call("GET", `/documentation/${rid}`));
	expect(read.status).toBe(404);

	const listed = await as(stranger)(() => call("GET", "/documentation/list"));
	expect(listed.body.documentations.some((doc: { rid: string }) => doc.rid === rid)).toBe(false);

	const bySource = await as(stranger)(() => call("GET", `/documentation/source/${source}`));
	expect(bySource.body.documentationRid).toBe(null);

	const search = await as(stranger)(() =>
		call("POST", "/documentation/search-custom-docs", { query: "hunter2" }),
	);
	expect(search.body.results).toEqual([]);

	const documents = await as(stranger)(() => call("PUT", `/documentation/${rid}/documents`, {}));
	expect(documents.status).toBe(404);

	const tampered = await as(stranger)(() => call("PUT", `/documentation/${rid}`, { name: "owned" }));
	expect(tampered.status).toBe(404);

	const removed = await as(stranger)(() => call("DELETE", `/documentation/${rid}`));
	expect(removed.status).toBe(404);

	const still = await as(owner)(() => call("GET", `/documentation/${rid}`));
	expect(still.status).toBe(200);
	expect(still.body.documentation.name).toBe("Private runbook");

	const mine = await as(owner)(() => call("PUT", `/documentation/${rid}/documents`, {}));
	expect(mine.body.documents.map((doc: { name: string }) => doc.name)).toEqual(["keys"]);

	await as(owner)(() => call("DELETE", `/documentation/${rid}`));
});
