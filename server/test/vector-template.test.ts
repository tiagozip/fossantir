import { beforeAll, expect, test } from "bun:test";
import { kvGet } from "../db";
import { dispatch, loadServices } from "../router";

beforeAll(loadServices);
import vector from "../services/vector";
import { fallbackUser, userContext } from "../lib/current-user";

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path.startsWith(vector.prefix) ? path : vector.prefix + path}`);
	const response = await dispatch(new Request(url, {
		method,
		...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
	}), url, url.pathname);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};

test("vector templates persist versions and render parameterized code", async () => {
	const created = await (
		await call("POST", "/vector/api/templates", {
			title: "first version",
			status: "ACTIVE",
			contents: { type: "code", code: { codeTemplate: "select {{column}}" } },
		})
	).json();
	const rid = created.templateRid;
	expect(created.version).toBe(1);
	const updated = await (
		await call("POST", `/templates/${rid}`, { title: "second version" })
	).json();
	expect(updated.version).toBe(2);
	expect(await kvGet("vector:template-versions", `${rid}:1`)).toMatchObject({ title: "first version", version: 1 });
	expect(await kvGet("vector:template-versions", `${rid}:2`)).toMatchObject({ title: "second version", version: 2 });
	expect((await (await call("GET", `/templates/${rid}`)).json()).title).toBe("second version");
	expect((await (await call("GET", `/template/${rid}`)).json()).title).toBe("second version");
	expect((await (await call("GET", `/template/${rid}/1`)).json()).title).toBe("first version");
	expect((await (await call("GET", `/templates/${rid}/versions/2`)).json()).title).toBe("second version");
	const batch = await (
		await call("POST", "/vector/api/templates-batchGetVersions", { templateVersions: { [rid]: [1, 2, 9] } })
	).json();
	expect(Object.keys(batch.templates[rid])).toEqual(["1", "2"]);
	expect(batch.templates[rid][1].title).toBe("first version");
	const legacyBatch = await (
		await call("POST", "/template/versions", { templateVersions: { [rid]: [1] } })
	).json();
	expect(legacyBatch.templates[rid][1].title).toBe("first version");
	const rendered = await (
		await call("POST", `/template/${rid}/1/render`, { parameterSet: { parameters: { column: "cost" } } })
	).json();
	expect(rendered.code).toBe("select cost");
	const renderedAgain = await (await call("POST", `/template/${rid}/1/render`, {
		parameterSet: { parameters: { column: { value: "quantity" } } },
	})).json();
	expect(renderedAgain.code).toBe("select quantity");
	const defaultResult = await call("POST", `/template/${rid}/1/default`);
	expect(defaultResult.status).toBe(200);
	expect((await defaultResult.json()).version).toBe(1);
	expect(await kvGet("vector:templates", rid)).toMatchObject({ version: 1, isDefault: true });
	expect(await kvGet("vector:template-versions", `${rid}:2`)).toMatchObject({ version: 2, isDefault: false });
	expect((await (await call("GET", `/templates/${rid}`)).json()).title).toBe("first version");
	await call("POST", `/template/${rid}/1/status`, { status: "BLACKLISTED" });
	const statuses = await (await call("GET", `/template/${rid}/status`)).json();
	expect(statuses.statuses.find((entry: { version: number }) => entry.version === 1).status).toBe("BLACKLISTED");
	expect((await kvGet<{ status: string }>("vector:template-versions", `${rid}:1`))?.status).toBe("BLACKLISTED");
	for (const path of ["/vector/api/templates", "/vector/api/template", "/template/recent", "/vector/api/templates-getRecent"]) {
		const list = await (await call("GET", path)).json();
		expect(list.some((entry: { rid: string }) => entry.rid === rid)).toBe(true);
	}
	expect((await (await call("GET", "/template/can-export")).json()).canExport).toBe(true);
	const third = await (await call("POST", `/templateV2/${rid}`, { title: "third" })).json();
	expect(third.version).toBe(3);
	const legacyCreated = await (await call("POST", "/vector/api/templatev2", { title: "legacy" })).json();
	expect((await (await call("GET", "/templates-getRecent")).json())[0].rid).toBe(legacyCreated.rid);
	await call("POST", `/template/${rid}/1/render`, { parameterSet: { parameters: { column: "quantity" } } });
	expect((await (await call("GET", "/template/recent")).json())[0].rid).toBe(rid);
	await userContext.run({ ...fallbackUser, id: crypto.randomUUID(), isAdmin: false }, async () => {
		expect(await (await call("GET", "/templates-getRecent")).json()).toEqual([]);
		expect((await (await call("GET", "/template/can-export")).json()).canExport).toBe(false);
	});
	expect((await call("DELETE", `/templates/${legacyCreated.rid}`)).status).toBe(200);
	const imported = await (await call("POST", "/templatev2/import/from-file/json", { title: "imported" })).json();
	expect((await (await call("GET", `/templates/${imported.rid}`)).json()).title).toBe("imported");
	const reimport = await (await call("POST", "/templatev2/import/from-file/json?filename=weather.json", { templateRid: imported.rid })).json();
	expect(reimport.version).toBe(2);
	expect(reimport.title).toBe("weather");
	expect((await (await call("GET", `/templates/${imported.rid}/versions/1`)).json()).title).toBe("imported");
	expect((await call("DELETE", `/templates/${imported.rid}`)).status).toBe(200);
	expect((await call("DELETE", `/template/${rid}`)).status).toBe(200);
	expect((await call("GET", `/templates/${rid}`)).status).toBe(404);
	expect(await kvGet("vector:templates", rid)).toBeUndefined();
	for (const version of [1, 2, 3])
		expect(await kvGet("vector:template-versions", `${rid}:${version}`)).toBeUndefined();
	expect(await kvGet(`vector:template-recent:${fallbackUser.id}`, rid)).toBeUndefined();
});
