import { expect, test } from "bun:test";
import { kvGet } from "../db";
import service, { eddieMigrate } from "../services/migrate";

const call = async (path: string, input: unknown, target = service) => {
	const url = new URL(path, "http://localhost");
	const response = await target.handle({ path, url, method: "PUT", req: new Request(url, { method: "PUT" }), body: async () => input });
	expect(response?.status).toBe(200);
	return response!.json();
};

test("migrate single upgrades a known transform to the latest definition version and rejects unknown ones", async () => {
	const upgraded = await call("/ai-fde/api/migrate/single", { function: { type: "transform", transform: { transformId: "llmCompletionToLiteral", transformVersion: { major: 1 }, arguments: { a: 1 } } } });
	expect(upgraded.type).toBe("success");
	expect(upgraded.success.function.transform.transformVersion).toEqual({ major: 2 });
	expect(upgraded.success.function.transform.arguments).toEqual({ a: 1 });
	const unknown = await call("/eddie/api/migrate/single", { function: { type: "transform", transform: { transformId: "noSuchTransform", transformVersion: { major: 1 } } } }, eddieMigrate);
	expect(unknown.type).toBe("error");
	expect(unknown.error.errors[0].functionMigrationNotSupportedError.functionId.transform.transformId).toBe("noSuchTransform");
	const history = await kvGet<Array<{ operation: string; output: unknown }>>("migrate", "history");
	expect(history?.at(-1)?.output).toEqual(unknown);
});

test("migrate batch and snapshot migrate every nested function", async () => {
	const known = { transformId: "llmCompletionToLiteral", transformVersion: { major: 1 } };
	const batch = await call("/ai-fde/api/migrate/batch", { functions: [known, { transformId: "missing", transformVersion: { major: 1 } }] });
	expect(batch.map((entry: { type: string }) => entry.type)).toEqual(["success", "error"]);
	expect(batch[0].success.function.transformVersion).toEqual({ major: 2 });
	const snapshot = await call("/ai-fde/api/migrate/migrate-snapshot", { nodes: [{ id: "n1", transform: known }, { id: "n2", other: true }] });
	expect(snapshot.nodes[0].transform.transformVersion).toEqual({ major: 2 });
	expect(snapshot.nodes[1]).toEqual({ id: "n2", other: true });
	const history = await kvGet<Array<{ operation: string; output: unknown }>>("migrate", "history");
	expect(history?.at(-1)).toEqual({ operation: "/migrate-snapshot", output: snapshot, input: { nodes: [{ id: "n1", transform: known }, { id: "n2", other: true }] } });
});
