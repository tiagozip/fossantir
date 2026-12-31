import { expect, test } from "bun:test";
import aiFde from "../services/ai-fde";
import { fallbackUser, userContext } from "../lib/current-user";
import reportService from "../services/report";

const call = async (method: string, path: string, value: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await aiFde.handle({ req: new Request(url, { method }), url, path: url.pathname, method, body: async () => value });
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBeGreaterThanOrEqual(200);
	expect(response.status).toBeLessThan(300);
	return response.json();
};

const createReport = async () => {
	const url = new URL("http://localhost/foundry-report/api/service/v1/create");
	const response = await reportService.handle({ req: new Request(url, { method: "POST" }), url, path: url.pathname, method: "POST", body: async () => ({ title: `Report ${crypto.randomUUID()}` }) });
	if (!response) throw new Error("report creation failed");
	return (await response.json()).reportRid as string;
};

test("report locks isolate reports and release selected widget locks", async () => {
	const rid = await createReport();
	const other = await createReport();
	const widget = "ri.report.main.widget.lock-test";
	const taken = await call("POST", "/report-lock/lock-elements", { reportRid: rid, locks: [{ widgetId: widget }] });
	expect(taken.locksTaken[0].lock.widgetId).toBe(widget);
	expect((await call("GET", `/report-lock/all-locks/${rid}`)).lockAndUsers.map((item: { lock: { widgetId: string } }) => item.lock.widgetId)).toContain(widget);
	expect((await call("GET", `/report-lock/all-locks/${other}`)).lockAndUsers).toEqual([]);
	const other2 = { ...fallbackUser, id: "other-user" };
	const contested = await userContext.run(other2, () => call("POST", "/report-lock/lock-elements", { reportRid: rid, locks: [{ widgetId: widget }] }));
	expect(contested.locksTaken).toEqual([]);
	const stolen = await userContext.run(other2, () => call("POST", "/report-lock/unlock-elements", { reportRid: rid, locks: [{ widgetId: widget }] }));
	expect(stolen.locksLost).toEqual([]);
	expect((await call("GET", `/report-lock/all-locks/${rid}`)).lockAndUsers[0].user).toBe(fallbackUser.id);
	expect((await call("POST", "/report-lock/unlock-elements", { reportRid: rid, locks: [{ widgetId: widget }] })).locksLost).toEqual([{ widgetId: widget }]);
	expect((await call("GET", `/report-lock/all-locks/${rid}`)).lockAndUsers).toEqual([]);
});

test("report replacement linking, promotion and demotion reflect current state", async () => {
	const rid = await createReport();
	const replacement = await createReport();
	const base = `/replacements/${rid}`;
	expect(await call("GET", base)).toBeNull();
	expect((await call("POST", `/replacements/${rid}/link`, { replacementRid: replacement })).replacements).toEqual([replacement]);
	expect((await call("POST", `/replacements/${rid}/link`, { replacementRid: replacement })).replacements).toEqual([replacement]);
	expect((await call("POST", base, { pageSize: 10 })).replacements).toEqual([replacement]);
	const second = await createReport();
	await call("POST", `${base}/link`, { replacementRid: second });
	const firstPage = await call("POST", base, { pageSize: 1 });
	expect(firstPage.replacements).toEqual([replacement]);
	expect((await call("POST", base, { pageSize: 1, pageToken: firstPage.nextPageToken })).replacements).toEqual([second]);
	expect((await call("POST", `/replacements/${rid}/promote`, { replacementRid: replacement })).primaryReplacement).toBe(replacement);
	expect(await call("GET", base)).toBe(replacement);
	expect((await call("POST", `/replacements/${rid}/demote-primary-replacement`)).primaryReplacement).toBeNull();
	expect(await call("GET", base)).toBeNull();
	expect((await call("POST", base, { pageSize: 10 })).replacements).toEqual([replacement, second]);
});
