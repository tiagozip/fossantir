import { expect, test } from "bun:test";
import { kvSet } from "../db";
import bootvisor from "../services/bootvisor-latest-version";

const call = async () => {
	const url = new URL("http://localhost/ai-fde/api/bootvisor/latest-version");
	const response = await bootvisor.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
	if (!response) throw new Error("unhandled version query");
	return response;
};

test("bootvisor latest version follows deployment configuration", async () => {
	await kvSet("bootvisor", "latest-version", { version: "1.141.2" });
	expect(await (await call()).json()).toEqual({ version: "1.141.2" });
	await kvSet("bootvisor", "latest-version", { version: "1.142.0" });
	expect(await (await call()).json()).toEqual({ version: "1.142.0" });
});
