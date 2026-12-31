import { expect, test } from "bun:test";
import service from "../services/object-view-editor";

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/hubble-server/api/object-views/v7/configuration${path}`);
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url, { method }), body: async () => value ?? {} });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};
const config = (title: string) => ({ tabs: [{ id: "t", metadata: { title } }], panels: [], objectSetPanels: [], fullWidthView: false });
const titleOf = async (response: Response) => (await response.json()).config.configuration.tabs[0]?.metadata.title;

for (const prefix of ["", "/v2"]) {
	const typeOf = () => (prefix ? `ri.ontology.main.object-type.audit-${crypto.randomUUID()}` : `audit-${crypto.randomUUID()}`);

	test(`load-config${prefix} serves the published view while drafts stay in the editor`, async () => {
		const base = `${prefix}/${typeOf()}`;
		await call("PUT", `${base}/store-config`, { config: config("live") });
		await call("PUT", `${base}/publish-by-default`, false);
		await call("PUT", `${base}/store-config`, { config: config("draft") });
		expect(await titleOf(await call("POST", `${base}/load-config`))).toBe("live");
		expect(await titleOf(await call("POST", `${base}/load-latest-saved-config`))).toBe("draft");
		expect((await call("PUT", `${base}/2/publish`)).status).toBe(204);
		expect(await titleOf(await call("POST", `${base}/load-config`))).toBe("draft");
	});

	test(`load-config${prefix} refuses a version that was never stored`, async () => {
		const base = `${prefix}/${typeOf()}`;
		await call("PUT", `${base}/store-config`, { config: config("only") });
		const missing = await call("POST", `${base}/9/load-config`);
		expect(missing.status).toBe(404);
		expect((await missing.json()).errorCode).toBe("NOT_FOUND");
		expect(await titleOf(await call("POST", `${base}/1/load-config`))).toBe("only");
	});

	test(`concurrent store-config${prefix} calls all persist`, async () => {
		const bases = Array.from({ length: 6 }, () => `${prefix}/${typeOf()}`);
		await Promise.all(bases.map((base) => call("PUT", `${base}/store-config`, { config: config(base) })));
		expect(await Promise.all(bases.map(async (base) => titleOf(await call("POST", `${base}/load-latest-saved-config`))))).toEqual(bases);
	});
}
