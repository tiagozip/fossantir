import { expect, test } from "bun:test";
import { pg } from "../db";
import { commitToBranch } from "../lib/code-repo";
import { dispatch, loadServices } from "../router";
import { settled } from "../services/jemma";

const call = async (method: string, path: string, input?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			...(input === undefined
				? {}
				: {
						body: JSON.stringify(input),
						headers: { "content-type": "application/json" },
					}),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

test("test results return execution outcomes for an existing CI job", async () => {
	await loadServices();
	const summary = await (await call("POST", "/jemma/api/builds", {
		jobs: [{ name: "checks", type: "Checks" }, { name: "test", type: "Test" }],
	})).json();
	await settled(summary.build.rid);
	const checksRid = summary.allJobs.find((job: {name: string}) => job.name === "checks").rid;
	const testRid = summary.allJobs.find((job: {name: string}) => job.name === "test").rid;
	const result = await call("GET", `/jemma/api/tests/${checksRid}`);
	expect(result.status).toBe(200);
	expect(await result.json()).toMatchObject({
		jobRid: checksRid,
		status: "SUCCESS",
		tests: expect.arrayContaining([{ name: "python-syntax", status: "SUCCESS", issues: [], output: "no python files" }]),
	});
	const other = await (await call("GET", `/jemma/api/tests/${testRid}`)).json();
	expect(other).toMatchObject({ jobRid: testRid, tests: [{ name: "test", output: "no test command configured in .fossantir-ci.yml" }] });
	expect((await call("GET", "/jemma/api/tests/missing-job")).status).toBe(404);
	const repositoryRid = `ri.stemma.main.repository.results-${crypto.randomUUID()}`;
	await commitToBranch(repositoryRid, "master", "test configuration", new Map([
		[".fossantir-ci.yml", 'test: "printf result-from-command; exit 3"\n'],
	]));
	const failed = await (await call("POST", "/jemma/api/builds", {
		repositoryRid, ref: "master", jobs: [{ name: "unit", type: "Test" }],
	})).json();
	await settled(failed.build.rid);
	const actual = await (await call("GET", `/jemma/api/tests/${failed.allJobs[0].rid}`)).json();
	expect(actual.status).toBe("FAILED");
	expect(actual.tests[0].status).toBe("FAILED");
	expect(actual.tests[0].output).toContain("result-from-command");
	expect(actual.tests[0].output).toContain("exited with code 3");
	const [persisted] = await pg`select value from kv where namespace = 'jemma' and key = 'jobs'`;
	const stored = persisted.value.entries.find(([rid]: [string, unknown]) => rid === failed.allJobs[0].rid)[1];
	expect(stored.status).toBe("FAILED");
	expect(stored.steps[0].log).toBe(actual.tests[0].output);
	expect((await (await call("GET", `/jemma/api/tests/${checksRid}`)).json()).status).toBe("SUCCESS");
	await commitToBranch(repositoryRid, "master", "repair test command", new Map([
		[".fossantir-ci.yml", 'test: "printf repaired-result"\n'],
	]));
	const repaired = await (await call("POST", "/jemma/api/builds", {
		repositoryRid, ref: "master", jobs: [{ name: "unit", type: "Test" }],
	})).json();
	await settled(repaired.build.rid);
	const repairedResult = await (await call("GET", `/jemma/api/tests/${repaired.allJobs[0].rid}`)).json();
	expect(repairedResult.status).toBe("SUCCESS");
	expect(repairedResult.tests[0].output).toContain("repaired-result");
	expect(repairedResult.tests[0].output).not.toContain("result-from-command");
	const originalResult = await (await call("GET", `/jemma/api/tests/${failed.allJobs[0].rid}`)).json();
	expect(originalResult).toEqual(actual);
});
