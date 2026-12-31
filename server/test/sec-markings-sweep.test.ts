import { afterAll, beforeAll, expect, test } from "bun:test";
import { cookiesOf, login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let origin = "";
let adminCookie = "";
let bobCookie = "";
let datasetRid = "";

const call = (cookie: string, method: string, path: string, body?: unknown) =>
	fetch(`${origin}${path}`, {
		method,
		headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin, cookie },
		body: body !== undefined ? JSON.stringify(body) : undefined,
	});

beforeAll(async () => {
	server = await startServer("fossantir_r18_sec_markings_sweep");
	origin = server.origin;
	const setup = await fetch(`${origin}/login/setup`, {
		method: "POST",
		headers: { "content-type": "application/json", origin },
		body: JSON.stringify({ username: "alice", displayName: "Alice", password: "alice password 1" }),
	});
	adminCookie = `FOSSANTIR_SESSION=${cookiesOf(setup).FOSSANTIR_SESSION}`;
	await call(adminCookie, "POST", "/fossantir/api/admin/users", { username: "bob", displayName: "Bob", password: "bob password 1" });
	bobCookie = (await login(origin, "bob", "bob password 1")).cookie;
	const category = await (await call(adminCookie, "POST", "/multipass/api/authz/markings/categories/v2", { displayName: "Sens" })).json();
	const marking = await (
		await call(adminCookie, "POST", `/multipass/api/authz/markings/categories/${category.category.id}/markings/v2`, {
			displayName: "Secret",
			principalIdsToGrant: [],
		})
	).json();
	const dataset = await (await call(adminCookie, "POST", "/fossantir/api/data/datasets", { name: "zqsweepname" })).json();
	datasetRid = dataset.rid;
	await call(adminCookie, "POST", `/fossantir/api/data/datasets/${datasetRid}/rows`, [{ id: "1", sweepcol: "TOPSECRET-SWEEP" }]);
	const marked = await call(adminCookie, "POST", `/compass/api/markings/${datasetRid}`, {
		markingPatches: [{ markingId: marking.marking.id, patchOperation: "ADD" }],
	});
	expect(marked.status).toBe(200);
}, 180_000);

afterAll(async () => {
	await server?.stop();
});

const rid = () => encodeURIComponent(datasetRid);
const paths = (): [string, string, unknown?][] => [
	["GET", "/fossantir/api/schema-export"],
	["GET", `/fossantir/api/schema-export/${datasetRid}`],
	["GET", `/fossantir/api/export/${datasetRid}?format=json`],
	["GET", `/fossantir/api/data/datasets`],
	["GET", `/fossantir/api/data/datasets/${datasetRid}`],
	["GET", `/fossantir/api/lineage`],
	["GET", `/fossantir/api/lineage/${datasetRid}`],
	["GET", `/fossantir/api/search-index/stats`],
	["POST", `/fossantir/api/search-index/query`, { query: "zqsweepname" }],
	["GET", `/hubble-server/api/graph`],
	["GET", `/foundry-metadata/api/datasets/${datasetRid}/schema`],
	["GET", `/foundry-schema-inference/api/datasets/${datasetRid}/branches/master/schema`],
	["GET", `/foundry-data-proxy/api/dataproxy/datasets/${datasetRid}/branches/master/csv`],
	["GET", `/foundry-data-proxy/api/dataproxy/tables`],
	["GET", `/foundry-catalog/api/catalog/datasets/${datasetRid}`],
	["POST", `/foundry-catalog/api/catalog/datasets`, { limit: 100 }],
	["GET", `/foundry-stats/api/stats/datasets/${datasetRid}/branches/master`],
	["GET", `/compass/api/resources/${datasetRid}`],
	["GET", `/compass/api/search/resources?query=zqsweepname`],
	["POST", `/monocle/api/search`, { query: "zqsweepname" }],
	["POST", `/ai-fde/api/v2/queries/execute`, { query: "select * from zqsweepname" }],
	["POST", `/foundry-sql-server/api/queries/explain`, { query: "select * from zqsweepname" }],
	["POST", `/foundry-sql-server/api/queries`, { query: "describe zqsweepname" }],
	["POST", `/foundry-sql-server/api/queries`, { query: "show columns in zqsweepname" }],
	["POST", `/foundry-sql-server/api/queries`, { query: "select 1 as x" }],
	["POST", `/foundry-sql-server/api/queries`, { query: `select * from \`${datasetRid}\`` }],
	["POST", `/foundry-sql-server/api/queries`, { query: "select * from information_schema.tables" }],
	["POST", `/foundry-sql-server/api/queries`, { query: "select * from duckdb_tables()" }],
	["POST", `/foundry-sql-server/api/queries`, { query: "select * from glob('**/*')" }],
	["GET", `/contour/api/dataset-preview/${datasetRid}`],
	["GET", `/graphql-gateway/api/health`],
];

test("no read endpoint exposes the marked dataset's rows or schema to an unmarked user", async () => {
	const leaks: string[] = [];
	for (const [method, path, body] of paths()) {
		const response = await call(bobCookie, method, path, body);
		const text = Buffer.from(await response.arrayBuffer()).toString("latin1");
		const hit = ["TOPSECRET-SWEEP", "sweepcol"].filter((needle) => text.includes(needle));
		if (!hit.length && response.status === 200 && text.includes(datasetRid) && !path.includes(rid()) && !path.includes(datasetRid))
			hit.push("rid-listed");
		if (hit.length) leaks.push(`${method} ${path} ${hit.join(",")}`);
	}
	expect(leaks).toEqual([]);
});
