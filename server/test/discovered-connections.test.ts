import { expect, test } from "bun:test";
import { connections, flush } from "../lib/store";
import service, { foundryOqlDiscovery } from "../services/discovered-connections";

const list = async (svc: typeof service, path: string) => {
	const url = new URL(path, "http://localhost");
	const response = await svc.handle({ url, path, method: "GET", req: new Request(url), body: async () => undefined });
	expect(response?.status).toBe(200);
	return response?.json();
};

test("connection discovery tracks persisted connection names on both bases", async () => {
	const path = "/ai-fde/api/discovered-connections";
	const connection = { rid: `ri.fossantir.main.connection.${crypto.randomUUID()}`, name: "Discovered Database", type: "sqlite" as const, config: {}, secretRef: "not exposed" };
	expect((await list(service, path))[connection.rid]).toBeUndefined();
	connections.push(connection);
	try {
		await flush();
		expect((await list(service, path))[connection.rid]).toBe(connection.name);
		expect((await list(foundryOqlDiscovery, "/foundry-oql/api/discovered-connections"))[connection.rid]).toBe(connection.name);
	} finally {
		connections.splice(connections.indexOf(connection), 1);
		await flush();
	}
	expect((await list(service, path))[connection.rid]).toBeUndefined();
});
