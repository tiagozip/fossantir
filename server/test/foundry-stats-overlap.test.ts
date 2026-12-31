import { describe, expect, test } from "bun:test";
import svc from "../services/foundry-stats";

const jsonResponse = async (body: unknown) => {
	const request = new Request("http://localhost/foundry-stats/api/stats/overlap", {
		method: "POST",
		body: JSON.stringify(body),
		headers: { "content-type": "application/json" },
	});

	const response = await svc.handle({
		path: "/foundry-stats/api/stats/overlap",
		method: "POST",
		url: new URL(request.url),
		body: async () => body,
		headers: request.headers,
	});
	if (!response) throw new Error("no response");
	return response.json();
};

describe("foundry-stats overlap", () => {
	test("returns shaped results array", async () => {
		const payload = {
			requests: [
				{ leftColumnName: "a", rightColumnName: "b" },
				{ leftColumn: "c", rightColumn: "d" },
			],
		};
		const res = await jsonResponse(payload);
		expect(Array.isArray(res.results)).toBe(true);
		expect(res.results.length).toBe(2);
		for (const row of res.results) {
			expect(row.overlapCount.type).toBe("exactValue");
			expect(row.overlapRatio.type).toBe("exactValue");
		}
	});
});
