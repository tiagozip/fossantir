import { describe, expect, test } from "bun:test";
import { login, startServer } from "./auth-server";

describe("model catalog language models", () => {
	test(
		"languageModelsV4 returns the 94 palantir-provided models",
		async () => {
		const server = await startServer("fossantir_test_model_catalog_models", {
			FOSSANTIR_ADMIN_USERNAME: "admin",
			FOSSANTIR_ADMIN_PASSWORD: "password123",
		});
		try {
			const { cookie } = await login(server.origin, "admin", "password123");
			const r = await fetch(`${server.origin}/graphql-gateway/api/bulk`, {
				method: "POST",
				headers: {
					origin: server.origin,
					"content-type": "application/json",
					cookie,
				},
				body: JSON.stringify({
					requests: [
						{
							name: "ModelCatalogViewableModelsQuery",
							variables: {
								attribution: { type: "user", user: {} },
								pageSize: 200,
								pageToken: null,
							},
						},
					],
				}),
			});
			expect(r.status).toBe(200);
			const text = await r.text();
			const first = text.split("\n\n").find(Boolean);
			expect(first).toBeTruthy();
			const parsed = JSON.parse((first ?? "{}").slice("data:".length));
			const values = parsed.data.languageModelsV4.values as unknown[];
			expect(values.length).toBe(94);
		} finally {
			await server.stop();
		}
		},
		180000,
	);
});
