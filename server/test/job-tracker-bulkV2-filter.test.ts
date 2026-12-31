import { describe, expect, test } from "bun:test";
import jobTracker from "../services/job-tracker";

describe("job-tracker bulkV2", () => {
	test("applies nested buildFilter.filter", async () => {
		const res = await jobTracker.handle({
			path: "/job-tracker/api/builds/bulkV2",
			url: new URL("http://example.test/job-tracker/api/builds/bulkV2"),
			method: "POST",
			body: async () => [
				{
					buildFilter: {
						filter: {
							branchIds: ["no-such-branch"],
						},
					},
					limit: 50,
				},
				{ buildFilter: { filter: { branchIds: ["master"] } }, limit: 1 },
			],
		});
		if (!res) throw new Error("no response");
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body[0].buildDetails).toEqual([]);
		expect(body[1].buildDetails).toHaveLength(1);
		expect(body[1].buildDetails[0].jobs[0].branchId).toBe("master");
	});
});
