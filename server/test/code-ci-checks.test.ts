import { expect, test } from "bun:test";
import { commitToBranch } from "../lib/code-repo";
import type { Ctx } from "../router";
import jemma from "../services/jemma";

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const ctx: Ctx = {
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => body ?? {},
	};
	return (await jemma.handle(ctx)) as Response;
};

const repo = (name: string) =>
	`ri.stemma.main.repository.${name}-${crypto.randomUUID()}`;

test("syntax error fails with the log line, clean repo succeeds", async () => {
	const bad = repo("bad");
	await commitToBranch(
		bad,
		"master",
		"init",
		new Map([["app.py", "def broken(:\n  pass\n"]]),
	);
	const good = repo("good");
	await commitToBranch(
		good,
		"master",
		"init",
		new Map([
			["app.py", "print('ok')\n"],
			["data.json", '{"a": 1}\n'],
			["cfg.yml", "a: 1\n"],
		]),
	);

	const failed = await (
		await call("POST", "/jemma/api/builds?wait=true", {
			repositoryRid: bad,
			ref: "master",
			jobs: [{ name: "ci", type: "Checks" }],
		})
	).json();
	expect(failed.buildStatus).toBe("FAILED");
	const job = failed.allJobs[0];
	expect(job.status).toBe("FAILED");
	expect(
		job.steps.find((s: { name: string }) => s.name === "python-syntax")
			.stepStatus,
	).toBe("FAILED");
	const logs = await (
		await call("GET", `/jemma/api/builds/${job.rid}/0/logs`)
	).text();
	expect(logs).toContain('File "app.py", line 1');
	expect(logs).toContain("python syntax error");
	const scan = await (
		await call("GET", `/jemma/api/builds/${job.rid}/code-scan-report`)
	).json();
	expect(scan.issues[0].path).toBe("app.py");

	const ok = await (
		await call("POST", "/jemma/api/builds?wait=true", {
			repositoryRid: good,
			ref: "master",
			jobs: [{ name: "ci", type: "Checks" }],
		})
	).json();
	expect(ok.buildStatus).toBe("SUCCEEDED");
	expect(ok.allJobs[0].status).toBe("SUCCEEDED");
});

test("job results differ per requested job name and type", async () => {
	const rid = repo("mixed");
	await commitToBranch(
		rid,
		"master",
		"init",
		new Map([
			["notes.txt", "trailing   \n"],
			["data.json", '{"a": 1}\n'],
			[".fossantir-ci.yml", 'test: "echo running tests && exit 3"\n'],
		]),
	);
	const res = await (
		await call("POST", "/jemma/api/builds?wait=true", {
			repositoryRid: rid,
			ref: "refs/heads/master",
			jobs: [
				{ name: "lint-job", type: "Checks" },
				{ name: "compile", type: "Build" },
				{ name: "unit", type: "Test" },
			],
		})
	).json();
	const byName = Object.fromEntries(
		res.allJobs.map((j: { name: string; status: string }) => [
			j.name,
			j.status,
		]),
	);
	expect(byName).toEqual({
		"lint-job": "FAILED",
		compile: "SUCCEEDED",
		unit: "FAILED",
	});
	expect(res.buildStatus).toBe("FAILED");
	const unit = res.allJobs.find((j: { name: string }) => j.name === "unit");
	const log = await (
		await call("GET", `/jemma/api/builds/${unit.rid}/0/logs`)
	).text();
	expect(log).toContain("running tests");
	expect(log).toContain("exited with code 3");
	const lint = res.allJobs.find((j: { name: string }) => j.name === "lint-job");
	const lintLog = await (
		await call("GET", `/jemma/api/builds/${lint.rid}/3/logs`)
	).text();
	expect(lintLog).toContain("notes.txt:1: trailing whitespace");

	const latest = await (
		await call(
			"GET",
			`/jemma/api/builds/latest?repositoryRid=${rid}&ref=master`,
		)
	).json();
	expect(latest.build.rid).toBe(res.build.rid);
	const graph = await (
		await call(
			"GET",
			`/jemma/api/builds/graph?repositoryRid=${rid}&ref=master`,
		)
	).json();
	expect(graph.jobs.length).toBe(3);
	expect(graph.jobStatus[unit.rid]).toBe("FAILED");
});

test("test command times out", async () => {
	const rid = repo("slow");
	await commitToBranch(
		rid,
		"master",
		"init",
		new Map([
			[".fossantir-ci.yml", "test:\n  command: sleep 5\n  timeout: 0.3\n"],
		]),
	);
	const res = await (
		await call("POST", "/jemma/api/builds?wait=true", {
			repositoryRid: rid,
			ref: "master",
			jobs: [{ name: "unit", type: "Test" }],
		})
	).json();
	expect(res.buildStatus).toBe("FAILED");
	const log = await (
		await call("GET", `/jemma/api/builds/${res.allJobs[0].rid}/0/logs`)
	).text();
	expect(log).toContain("timed out");
});

test("builds queue asynchronously and abort kills the running job", async () => {
	const rid = repo("abort");
	await commitToBranch(
		rid,
		"master",
		"init",
		new Map([
			[".fossantir-ci.yml", "test:\n  command: sleep 20\n  timeout: 60\n"],
		]),
	);
	const started = Date.now();
	const res = await (
		await call("POST", "/jemma/api/builds", {
			repositoryRid: rid,
			ref: "master",
			jobs: [
				{ name: "unit", type: "Test" },
				{ name: "lint", type: "Checks" },
			],
		})
	).json();
	expect(res.buildStatus).toBe("RUNNING");
	expect(Date.now() - started).toBeLessThan(2000);
	const abort = await call("POST", `/jemma/api/builds/${res.build.rid}/abort`);
	expect(abort.status).toBe(204);
	expect(Date.now() - started).toBeLessThan(5000);
	const after = await (
		await call("GET", `/jemma/api/builds/${res.build.rid}/full-summary`)
	).json();
	expect(after.buildStatus).toBe("CANCELED");
	expect(after.allJobs.map((job: { status: string }) => job.status)).toEqual([
		"CANCELED",
		"CANCELED",
	]);
	const latest = await (
		await call(
			"GET",
			`/jemma/api/builds/latest?repositoryRid=${rid}&ref=master`,
		)
	).json();
	expect(latest.buildStatus).toBe("CANCELED");
});
