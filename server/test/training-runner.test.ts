import { expect, test } from "bun:test";
import { migrate } from "../db";
import { currentUser } from "../lib/current-user";
import { trainingRunner } from "../lib/training-runner";
import service from "../services/llm-providers";

await migrate();

const call = async (path: string, method: string, data?: unknown) => {
	const url = new URL(`http://localhost:5321${path}`);
	const response = await service.handle({
		url,
		path: url.pathname,
		method,
		req: new Request(url, { method }),
		body: async () => data,
	});
	if (!response) throw new Error(`No response for ${path}`);
	return response;
};

const path = "/fossantir/api/ai-models/training-runner";

test("training runner defaults to local and persists a choice", async () => {
	expect(currentUser().isAdmin).toBe(true);
	const before = (await (await call(path, "GET")).json()) as {
		runner: string;
		runners: { id: string }[];
	};
	expect(before.runners.map((r) => r.id)).toEqual(["local", "modal", "beam"]);
	const saved = await call(path, "PUT", { runner: "modal" });
	expect(saved.status).toBe(200);
	expect(((await saved.json()) as { runner: string }).runner).toBe("modal");
	expect(await trainingRunner()).toBe("modal");
	await call(path, "PUT", { runner: before.runner });
});

test("training runner rejects unknown runners", async () => {
	const response = await call(path, "PUT", { runner: "lambda" });
	expect(response.status).toBe(400);
	expect(await trainingRunner()).not.toBe("lambda");
});
