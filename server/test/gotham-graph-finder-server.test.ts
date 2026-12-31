import { afterAll, beforeAll, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";
const call = async (path: string, init?: RequestInit) => fetch(`${server.origin}${path}`, { ...init, headers: { cookie, "content-type": "application/json", ...init?.headers } });

beforeAll(async () => {
	server = await startServer("fossantir_test_graph_finder_multi", { FOSSANTIR_ADMIN_USERNAME: "root", FOSSANTIR_ADMIN_PASSWORD: "root password 1", FOSSANTIR_PRODUCT: "gotham" });
	cookie = (await login(server.origin, "root", "root password 1")).cookie;
}, 180000);
afterAll(async () => { await server?.stop(); });

test("Compass indexes persisted graph, dossier, document, map and board files with linked object references", async () => {
	const refs = {
		graphs: { title: "Harbor graph", nodes: [{ type: "inv_organizations", pk: "O1" }] },
		dossiers: { title: "Harbor dossier", objects: ["inv_organizations/O1"] },
		documents: { title: "Harbor document", source: "inv_organizations/O1" },
		maps: { title: "Harbor map", droppedLayer: { name: "Places", members: [{ type: "inv_organizations", pk: "O1" }] } },
		boards: { name: "Harbor board", cards: [{ type: "inv_organizations", pk: "O1" }] },
	};
	const ids: string[] = [];
	for (const [kind, body] of Object.entries(refs)) {
		const response = await call(`/gotham/api/v1/${kind}`, { method: "POST", body: JSON.stringify(body) });
		expect(response.ok).toBe(true);
		const saved = await response.json() as { id: string };
		ids.push(saved.id);
		const read = await call(`/gotham/api/v1/${kind}/${encodeURIComponent(saved.id)}`).then((result) => result.json());
		expect(read).toMatchObject(body);
	}
	const hits = await call("/compass/api/search?limit=100", { method: "POST", body: JSON.stringify({ text: "Harbor", filter: { trashStatus: "NOT_TRASHED" } }) }).then((response) => response.json()) as { result: { rid: string } }[];
	for (const id of ids) expect(hits.map(({ result }) => result.rid)).toContain(id);
});
