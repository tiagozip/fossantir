import { expect, test } from "bun:test";
import type { Service } from "../router";
import stemma from "../services/stemma";
import workstate from "../services/stemma-work-state";

const call = async (
	service: Service,
	path: string,
	method = "GET",
	data?: unknown,
) => {
	const url = new URL(`http://localhost${service.prefix}${path}`);
	const req = new Request(url, {
		method,
		body:
			data === undefined
				? undefined
				: typeof data === "string"
					? data
					: JSON.stringify(data),
	});
	const response = await service.handle({
		req,
		url,
		path: decodeURIComponent(url.pathname),
		method,
		body: () => req.json().catch(() => ({})),
	});
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return response;
};

test("draft file writes survive reads and stay isolated from repository contents", async () => {
	const repositoryRid = "ri.stemma.main.repository.demo-transforms";
	const state = await (
		await call(
			workstate,
			`/repos/${repositoryRid}/work-states/refs%2Fheads%2Fmaster`,
		)
	).json();
	const root = `/work-states/${state.rid}`;
	expect(
		(
			await call(
				workstate,
				`${root}/paths/files/roundtrip.txt`,
				"POST",
				"saved draft",
			)
		).status,
	).toBe(204);
	const batch = await (
		await call(workstate, `${root}/paths/contents`, "POST", ["/roundtrip.txt"])
	).json();
	expect(batch.pathContents[0].metadata.path).toBe("roundtrip.txt");
	const saved = await (
		await call(workstate, `${root}/paths/contents/roundtrip.txt`)
	).json();
	expect(Buffer.from(saved.fileContents, "base64").toString()).toBe(
		"saved draft",
	);
	expect(
		(await call(stemma, `/repos/${repositoryRid}/paths/contents/roundtrip.txt`))
			.status,
	).toBe(204);
	const status = await (await call(workstate, `${root}/status`)).json();
	expect(status.fileChanges.addedFiles).toContain("roundtrip.txt");
	expect(
		(
			await call(workstate, `${root}/paths/bulkFiles`, "POST", {
				files: [
					{
						path: "roundtrip.txt",
						base64Contents: Buffer.from("bulk update").toString("base64"),
					},
				],
			})
		).status,
	).toBe(204);
	const updated = await (
		await call(workstate, `${root}/paths/contents/roundtrip.txt`)
	).json();
	expect(Buffer.from(updated.fileContents, "base64").toString()).toBe(
		"bulk update",
	);
	expect(
		(
			await call(workstate, `${root}/paths/bulkFiles`, "POST", {
				files: [
					{ path: "must-not-exist.txt", base64Contents: "" },
					{ path: "../invalid", base64Contents: "" },
				],
			})
		).status,
	).toBe(400);
	expect(
		(await call(workstate, `${root}/paths/contents/must-not-exist.txt`)).status,
	).toBe(204);
	expect(
		(await call(workstate, `${root}/paths/contents/roundtrip.txt`, "DELETE"))
			.status,
	).toBe(204);
	expect(
		(await call(workstate, `${root}/paths/contents/roundtrip.txt`)).status,
	).toBe(204);
});

test("repository directory reads include every intermediate directory and file", async () => {
	const response = await call(
		stemma,
		"/repos/ri.stemma.main.repository.demo-transforms/paths/contents/%2F",
	);
	const result = await response.json();
	expect(
		result.directoryContents.map((entry: { path: string }) => entry.path),
	).toEqual(
		expect.arrayContaining([
			"transforms-python",
			"transforms-python/src",
			"transforms-python/src/myproject",
			"transforms-python/src/myproject/datasets",
			"transforms-python/src/myproject/datasets/flights.py",
		]),
	);
});

test("repository settings retain supported writes and reject unknown settings", async () => {
	const root = "/repos/ri.stemma.main.repository.demo-transforms/settings";
	expect(
		(await call(stemma, `${root}/requireCommitMessage`, "POST", true)).status,
	).toBe(204);
	expect((await (await call(stemma, root)).json()).requireCommitMessage).toBe(
		true,
	);
	expect(
		(
			await call(
				stemma,
				`${root}/requireCommitMessage`,
				"POST",
				"not-a-boolean",
			)
		).status,
	).toBe(400);
	expect(
		(await call(stemma, `${root}/isDatasetDisplayModeEditable`, "POST", false))
			.status,
	).toBe(400);
	expect(
		(await call(stemma, `${root}/requireCommitMessage`, "POST", false)).status,
	).toBe(204);
});

test("empty repositories publish draft snapshots only after a push", async () => {
	const repository = await (
		await call(stemma, "/repos", "POST", {
			path: `/Home/Demo Project/test-${crypto.randomUUID()}`,
		})
	).json();
	expect(repository.rid).toStartWith("ri.stemma.main.repository.");
	const state = await (
		await call(workstate, "/repos", "POST", {
			repositoryRid: repository.rid,
			branchName: "master",
		})
	).json();
	const root = `/work-states/${state.rid}`;
	expect(
		(await call(workstate, `${root}/paths/contents/README.md`)).status,
	).toBe(204);
	await call(
		workstate,
		`${root}/paths/files/hello.py`,
		"POST",
		"print('hello')",
	);
	await call(workstate, `${root}/paths/files/later.py`, "POST", "uncommitted");
	const commit = await (
		await call(workstate, `${root}/commit`, "POST", {
			commitMessage: "add hello",
			filePatterns: ["hello.py"],
		})
	).json();
	expect(commit.gitStatus.currentVersion).toMatch(/^[a-f0-9]{40}$/);
	expect(
		(await call(stemma, `/repos/${repository.rid}/paths/contents/hello.py`))
			.status,
	).toBe(204);
	const pushed = await (
		await call(workstate, `${root}/push`, "POST", {})
	).json();
	expect(pushed.result).toBe("OK");
	expect(
		(await call(stemma, `/repos/${repository.rid}/paths/contents/later.py`))
			.status,
	).toBe(204);
	expect(pushed.gitStatus.fileChanges.addedFiles).toEqual(["later.py"]);
	const saved = await (
		await call(stemma, `/repos/${repository.rid}/paths/contents/hello.py`)
	).json();
	expect(Buffer.from(saved.fileContents, "base64").toString()).toBe(
		"print('hello')",
	);
	expect(
		(await (await call(stemma, `/repos/${repository.rid}/head`)).json())
			.commitHash,
	).toBe(commit.gitStatus.currentVersion);
	expect(
		(await (await call(workstate, `${root}/push`, "POST", {})).json()).result,
	).toBe("UP_TO_DATE");
});

test("empty template initialization publishes a resolved repository head", async () => {
	const repository = await (
		await call(stemma, "/repos", "POST", {
			path: `/Home/Demo Project/empty-${crypto.randomUUID()}`,
		})
	).json();
	const headPath = `/repos/${repository.rid}/head`;
	expect(
		(await (await call(stemma, headPath)).json()).peeledCommitHash,
	).toBeUndefined();
	const state = await (
		await call(workstate, "/repos", "POST", {
			repositoryRid: repository.rid,
			branchName: "master",
		})
	).json();
	const root = `/work-states/${state.rid}`;
	const commit = await (
		await call(workstate, `${root}/commit`, "POST", {
			commitMessage: "Initialize repository",
			filePatterns: [],
			emptyCommit: true,
		})
	).json();
	expect(
		(await (await call(stemma, headPath)).json()).peeledCommitHash,
	).toBeUndefined();
	await call(workstate, `${root}/push`, "POST", { force: false });
	const head = await (await call(stemma, headPath)).json();
	expect(head.commitish).toBe("refs/heads/master");
	expect(head.peeledCommitHash).toBe(commit.gitStatus.currentVersion);
	expect(head.commitHash).toBe(head.peeledCommitHash);
});

test("work-state log, blame and revert follow local commits", async () => {
	const repository = await (
		await call(stemma, "/repos", "POST", {
			path: `/Home/Demo Project/history-${crypto.randomUUID()}`,
		})
	).json();
	const state = await (
		await call(workstate, "/repos", "POST", {
			repositoryRid: repository.rid,
			branchName: "master",
		})
	).json();
	const root = `/work-states/${state.rid}`;
	const save = (path: string, text: string) =>
		call(workstate, `${root}/paths/files/${path}`, "POST", text);
	const commit = async (message: string, patterns = ["*"]) =>
		(
			await (
				await call(workstate, `${root}/commit`, "POST", {
					commitMessage: message,
					filePatterns: patterns,
				})
			).json()
		).gitStatus.currentVersion as string;
	await save("a.txt", "one\ntwo\nthree\n");
	const first = await commit("first");
	await save("a.txt", "one\ntwo changed\nthree\nfour\n");
	await save("b.txt", "other\n");
	const second = await commit("second");

	const log = await (
		await call(workstate, `/work-states/commits/..${state.rid}:${second}`)
	).json();
	expect(log.values.map((entry: { hash: string }) => entry.hash)).toEqual([
		second,
		first,
	]);
	const ranged = await (
		await call(workstate, `/work-states/commits/${state.rid}:${first}..${state.rid}:${second}`)
	).json();
	expect(ranged.values.map((entry: { hash: string }) => entry.hash)).toEqual([
		second,
	]);
	const scoped = await (
		await call(workstate, `/work-states/commits/..${state.rid}:${second}?path=b.txt`)
	).json();
	expect(scoped.values).toHaveLength(1);

	const blame = await (await call(workstate, `${root}/blame/a.txt`)).json();
	expect(
		blame.blameRows.map(
			(row: { rawText: string; commit: { hash: string } }) => [
				row.rawText,
				row.commit.hash,
			],
		),
	).toEqual([
		["one", first],
		["two changed", second],
		["three", first],
		["four", second],
	]);
	await save("a.txt", "one\nlocal edit\nthree\nfour\n");
	const dirty = await (await call(workstate, `${root}/blame/a.txt`)).json();
	expect(dirty.blameRows[1].commit.message).toBe("dirty working state");
	expect(dirty.blameRows[0].commit.hash).toBe(first);
	expect((await call(workstate, `${root}/blame/missing.txt`)).status).toBe(404);
	expect(
		(await call(workstate, `${root}/revert`, "POST", { commitish: second }))
			.status,
	).toBe(409);
	await call(workstate, `${root}/checkout/files`, "POST", {
		filePatterns: ["a.txt"],
		commitish: second,
	});

	const reverted = await (
		await call(workstate, `${root}/revert`, "POST", { commitish: second })
	).json();
	expect(reverted.revertSuccessful).toBe(true);
	expect(reverted.revertStatus).toBe("REVERTED");
	const after = await (await call(workstate, `${root}/paths/contents/a.txt`)).json();
	expect(Buffer.from(after.fileContents, "base64").toString()).toBe(
		"one\ntwo\nthree\n",
	);
	expect((await call(workstate, `${root}/paths/contents/b.txt`)).status).toBe(
		204,
	);
	expect(reverted.gitStatus.fileChanges.addedFiles).toEqual([]);
	expect(
		(await call(workstate, `${root}/revert`, "POST", { commitish: "nope" }))
			.status,
	).toBe(404);
	await call(workstate, `${root}/push`, "POST", {});
	const published = await (
		await call(stemma, `/repos/${repository.rid}/blame/a.txt`)
	).json();
	expect(published.blameRows).toHaveLength(3);
	expect(published.blameRows[0].commit.hash).toBe(first);
	const unknownOperation = await call(
		workstate,
		`${root}/unknown-operation`,
		"POST",
		{},
	);
	expect(unknownOperation.status).toBe(500);
	expect((await unknownOperation.json()).errorCode).toBe("FAILED_PRECONDITION");
});
