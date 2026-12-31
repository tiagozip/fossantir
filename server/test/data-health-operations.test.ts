import { expect, test } from "bun:test";
import service from "../services/data-health";

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost/data-health/api${path}`);
	const response = await service.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => input });
	if (!response) throw new Error(`unhandled ${path}`);
	expect(response.status).toBe(200);
	return response.json();
};

test("bulk checks are persisted, retrieved, and filtered by schedule", async () => {
	const scheduleRid = `ri.scheduler.main.schedule.${crypto.randomUUID()}`;
	const requests = [
		{ checkName: "freshness", schedule: { scheduleRid }, participants: [] },
		{ checkName: "schema", schedule: { scheduleRid: "other" }, participants: [] },
	];
	const rids = await call("POST", "/checks/v2/bulk", requests);
	try {
		expect(rids).toHaveLength(2);
		const found = await call("POST", "/checks/v2/bulk/get", { checkRids: [...rids, "missing"] });
		expect(Object.keys(found).sort()).toEqual([...rids].sort());
		expect(found[rids[0]].checkName).toBe("freshness");
		const scheduled = await call("GET", `/checks/v2/by-schedule/${scheduleRid}`);
		expect(scheduled.map((check: { checkRid: string }) => check.checkRid)).toEqual([rids[0]]);
	} finally {
		await call("DELETE", "/checks/v2/bulk", rids);
	}
});
