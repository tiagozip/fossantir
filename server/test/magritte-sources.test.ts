import { beforeAll, expect, test } from "bun:test";
import { dispatch, loadServices } from "../router";

const prefix = "/magritte-coordinator/api";

beforeAll(async () => {
	await loadServices();
});

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${prefix}${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: value === undefined ? undefined : JSON.stringify(value),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

type Page = { values: Record<string, unknown>[]; nextPageToken: string | null; totalCount: number };

test("sources, syncs and agents are backed by the source registry", async () => {
	const name = `pg-${crypto.randomUUID().slice(0, 8)}`;
	const rid = (await (
		await call("POST", "/source-store/source/v3", { name, source: { type: "postgres" } })
	).json()) as string;
	expect(rid).toStartWith("ri.magritte.main.source.");

	const ids = (await (await call("GET", "/source-store/sources/rids")).json()) as string[];
	expect(ids).toContain(rid);

	const all = (await (await call("GET", "/sources")).json()) as Page;
	expect(all.values.some((s) => s.rid === rid)).toBe(true);

	const one = (await (await call("GET", `/sources/${rid}`)).json()) as Record<string, unknown>;
	expect(one.name).toBe(name);
	expect(one.sourceType).toBe("postgres");

	const found = (await (await call("GET", `/sources/search?query=${name}`)).json()) as Page;
	expect(found.values.map((s) => s.rid)).toEqual([rid]);

	const stale = (await (await call("GET", "/sources/stale-sources")).json()) as Page;
	expect(stale.values.some((s) => s.rid === rid)).toBe(true);

	const status = (await (await call("GET", `/sources/${rid}/status`)).json()) as Record<string, unknown>;
	expect(status.status).toBe("HEALTHY");

	const syncs = (await (await call("GET", `/sources/${rid}/syncs`)).json()) as Page;
	expect(syncs.values).toEqual([]);

	const agent = (await (await call("POST", "/agents", { name: "edge" })).json()) as { rid: string };
	expect((await call("GET", `/agents/${agent.rid}`)).status).toBe(200);
	await call("PUT", `/sources/${rid}/agents`, [agent.rid]);
	const attached = (await (await call("GET", `/sources/${rid}/agents`)).json()) as Page;
	expect(attached.values.map((a) => a.rid)).toEqual([agent.rid]);
	const listed = { values: (await (await call("GET", "/agents")).json()) as Page["values"] };
	expect(listed.values.find((a) => a.rid === agent.rid)?.sourceRids).toEqual([rid]);

	const allSyncs = (await (await call("GET", `/syncs?sourceRid=${rid}`)).json()) as Page;
	expect(allSyncs.totalCount).toBe(0);

	expect((await call("DELETE", `/agents/${agent.rid}`)).status).toBe(200);
	expect((await call("GET", `/agents/${agent.rid}`)).status).toBe(404);
	expect((await call("DELETE", `/sources/${rid}`)).status).toBe(200);
	expect((await call("GET", `/sources/${rid}`)).status).toBe(404);
	expect((await call("GET", `/sources/${rid}/status`)).status).toBe(404);
});

test("pagination splits the source list", async () => {
	for (const n of [1, 2, 3])
		await call("POST", "/source-store/source/v3", { name: `page-${n}` });
	const first = (await (await call("GET", "/sources?pageSize=2")).json()) as Page;
	expect(first.values.length).toBe(2);
	expect(first.nextPageToken).toBe("2");
});
