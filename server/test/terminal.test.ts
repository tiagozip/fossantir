import { expect, test } from "bun:test";
import { commitToBranch, createBranch } from "../lib/code-repo";
import { dispatch, loadServices } from "../router";

const call = async (path: string, body: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await dispatch(
		new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${path}`);
	return response;
};

test("terminal executes input in the deployment workspace without exposing the host", async () => {
	await loadServices();
	const repositoryRid = `ri.stemma.main.repository.terminal-${crypto.randomUUID()}`;
	const base = await commitToBranch(repositoryRid, "master", "add terminal fixture", new Map([
		["fixture.txt", "master data\n"],
	]));
	expect(await createBranch(repositoryRid, "preview", base.hash)).toBe(true);
	await commitToBranch(repositoryRid, "preview", "change terminal fixture", new Map([
		["fixture.txt", "isolated repository data\n"],
	]));
	const container = await (await call("/foundry-container-service/api/containers", { name: "terminal test", repositoryRid })).json();
	const deployment = await (
		await call(`/foundry-container-service/api/containers/${container.rid}/deployments?branch=preview`, {})
	).json();
	const path = `/foundry-container-service/api/deployments/${deployment.deploymentRid}/terminal/execute-command`;
	const first = await call(path, { command: "printf 'first'; printf 'failure' >&2; exit 7" });
	expect(first.status).toBe(200);
	expect(await first.json()).toEqual({ stdout: "first", stderr: "failure", exitCode: 7 });
	const second = await call(path, {
		command: "printf '%s' \"$HOME\"; test ! -e /srv/host-only",
		directory: "subdir",
	});
	expect(await second.json()).toEqual({ stdout: "/workspace", stderr: "", exitCode: 0 });
	const snapshot = await call(path, { command: "cat fixture.txt" });
	expect(await snapshot.json()).toEqual({ stdout: "isolated repository data\n", stderr: "", exitCode: 0 });
	const computed = await call(path, { command: "printf '%s' \"$((19 * 23))\"" });
	expect(await computed.json()).toEqual({ stdout: "437", stderr: "", exitCode: 0 });
	const network = await call(path, { command: "test ! -e /sys/class/net/eth0 && test ! -e /etc/passwd" });
	expect(await network.json()).toEqual({ stdout: "", stderr: "", exitCode: 0 });
	const invalid = await call(path, { command: "pwd", directory: "../../" });
	expect((await invalid.json()).exitCode).toBe(2);
	const missing = await call("/foundry-container-service/api/deployments/missing/terminal/execute-command", { command: "pwd" });
	expect(missing.status).toBe(404);
});
