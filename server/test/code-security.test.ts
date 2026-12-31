import { expect, test } from "bun:test";
import { commitToBranch } from "../lib/code-repo";
import { state as compassState } from "../lib/compass-state";
import {
	type CurrentUser,
	LEGACY_USER_ID,
	userContext,
} from "../lib/current-user";
import { resources } from "../lib/store";
import type { Service } from "../router";
import security from "../services/jemma-security";
import stemma from "../services/stemma";
import workstate from "../services/stemma-work-state";
import { call as conjureCall } from "./conjure-call";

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
				: typeof data === "string" && path.includes("/paths/files/")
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

const securityCall = (path: string, method = "GET", data?: unknown) =>
	conjureCall(security, method, `/jemma/api${path}`, data);

const outsider: CurrentUser = {
	id: "00000000-0000-4000-8000-0000000000aa",
	username: "outsider",
	displayName: "Outsider",
	email: "outsider@example.com",
	isAdmin: false,
};

const source = (input: string, output: string) =>
	`from transforms.api import transform_df, Input, Output\n\n\n@transform_df(\n    Output("${output}"),\n    source=Input("${input}"),\n)\ndef compute(source):\n    return source\n`;

const OTHER_INPUT = "/Foundry/Home/Demo Project/datasets/flights";

test("security summaries list inputs and outputs outside the repository project", async () => {
	const stamp = new Date().toISOString();
	const own = {
		rid: `ri.compass.main.folder.${crypto.randomUUID()}`,
		name: `own-${crypto.randomUUID()}`,
		type: "compass-project" as const,
		parent: "ri.compass.main.folder.home",
		createdBy: LEGACY_USER_ID,
		createdAt: stamp,
		updatedAt: stamp,
	};
	resources.push(own);
	const repository = await (
		await call(stemma, "/repos", "POST", {
			name: `scoped-${crypto.randomUUID()}`,
			parentRid: own.rid,
		})
	).json();
	const rid = repository.rid;
	await commitToBranch(
		rid,
		"master",
		"inside project",
		new Map([
			["transforms-python/src/a.py", source(`/Foundry/Home/${own.name}/in`, `/Foundry/Home/${own.name}/out`)],
		]),
	);
	expect(await (await securityCall(`/security/${rid}/mode`)).json()).toBe(
		"UNSET_MODE",
	);
	const clean = await (await securityCall(`/security/${rid}/master/summary`)).json();
	expect(clean.inputsOutsideProject).toEqual({});
	expect(clean.outputsOutsideProject).toEqual({});

	const flights = resources.find(
		(r) => r.type === "dataset" && r.name === "flights",
	);
	const flightsClean = resources.find(
		(r) => r.type === "dataset" && r.name === "airports",
	);
	expect(flights).toBeTruthy();
	expect(flightsClean).toBeTruthy();
	await commitToBranch(
		rid,
		"leaky",
		"outside inputs and outputs",
		new Map([
			["transforms-python/src/a.py", source(OTHER_INPUT, "/Foundry/Home/Demo Project/datasets/airports")],
		]),
	);
	const leaky = await (await securityCall(`/security/${rid}/leaky/summary`)).json();
	expect(Object.keys(leaky.inputsOutsideProject)).toEqual([flights?.rid]);
	expect(leaky.inputsOutsideProject[flights?.rid ?? ""].hasPermissionToImport).toBe(true);
	expect(leaky.inputsOutsideProject[flights?.rid ?? ""].codeFilePaths).toEqual([
		"transforms-python/src/a.py",
	]);
	expect(Object.keys(leaky.outputsOutsideProject)).toEqual([flightsClean?.rid]);
	expect(leaky.paths[flights?.rid ?? ""]).toBe("/Home/Demo Project/datasets/flights");

	const recent = await (await securityCall(`/security/${rid}/recent-branches/summary`)).json();
	expect(recent).toEqual({ leaky, master: clean });

	const byBranch = await (
		await securityCall(`/security/${rid}/enforceable-mode-by-branch?branches=master&branches=leaky`)
	).json();
	expect(byBranch).toEqual({ master: "SECURE_MODE", leaky: "INSECURE_MODE" });

	compassState.imports[own.rid] = [flights?.rid ?? ""];
	const imported = await (await securityCall(`/security/${rid}/leaky/summary`)).json();
	expect(imported.inputsOutsideProject).toEqual({});
	delete compassState.imports[own.rid];

	expect(
		(await securityCall(`/security/${rid}/enforced-mode`, "PUT", "SECURE_MODE")).status,
	).toBe(204);
	expect(await (await securityCall("/security/is-migration-started")).json()).toBe(true);
	expect(await (await securityCall(`/security/${rid}/mode`)).json()).toBe("SECURE_MODE");
	expect(
		await (await securityCall(`/security/${rid}/should-prompt-to-enforce`)).json(),
	).toBe(true);
	expect(
		(await securityCall(`/security/${rid}/enforced-mode`, "PUT", "NOPE")).status,
	).toBe(400);
	expect(
		(
			await userContext.run(outsider, () =>
				securityCall(`/security/${rid}/enforced-mode`, "PUT", "INSECURE_MODE"),
			)
		).status,
	).toBe(403);

	const state = await (
		await call(workstate, `/repos/${rid}/work-states/refs%2Fheads%2Fmaster`)
	).json();
	const root = `/work-states/${state.rid}`;
	await call(
		workstate,
		`${root}/paths/files/transforms-python/src/a.py`,
		"POST",
		source(OTHER_INPUT, `/Foundry/Home/${own.name}/out`),
	);
	await call(workstate, `${root}/commit`, "POST", {
		commitMessage: "add outside input",
		filePatterns: ["*"],
	});
	const rejected = await (
		await call(workstate, `${root}/push`, "POST", { force: false })
	).json();
	expect(rejected.result).toBe("REJECTED_OTHER_REASON");
	expect(rejected.message).toContain(flights?.rid);
	const head = await (await call(stemma, `/repos/${rid}/head`)).json();
	expect(head.commitHash).not.toBe(rejected.gitStatus.currentVersion);

	expect(
		(await securityCall(`/security/${rid}/enforced-mode`, "PUT", "INSECURE_MODE")).status,
	).toBe(204);
	expect(
		await (await securityCall(`/security/${rid}/should-prompt-to-enforce`)).json(),
	).toBe(false);
	const allowed = await (
		await call(workstate, `${root}/push`, "POST", { force: false })
	).json();
	expect(allowed.result).toBe("OK");

	expect(
		(await securityCall(`/security/${rid}/enforced-mode`, "PUT", "SECURE_MODE")).status,
	).toBe(409);
	expect((await call(stemma, `/repos/${rid}`, "DELETE")).status).toBe(204);
	expect(
		(await securityCall(`/security/${rid}/mode`)).status,
	).toBe(404);
});
