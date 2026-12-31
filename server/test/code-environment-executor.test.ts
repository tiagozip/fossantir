import { expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = join(tmpdir(), `fossantir-code-env-test-${crypto.randomUUID()}`);
process.env.FOSSANTIR_CODE_ENV_DIR = dir;
process.env.FOSSANTIR_CODE_TIMEOUT_MS = "15000";

const { default: executor } = await import(
	"../services/code-environment-executor"
);

const call = async (
	method: string,
	suffix: string,
	value?: unknown,
	raw?: Uint8Array,
) => {
	const url = new URL(
		`http://localhost/code-environment-executor/api${suffix}`,
	);
	const req = new Request(url, {
		method,
		body: raw ?? (value === undefined ? undefined : JSON.stringify(value)),
	});
	const response = await executor.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: () => req.json().catch(() => ({})),
	});
	if (!response) throw new Error(`Unhandled ${method} ${suffix}`);
	return response;
};

const bash = (fsId: string, command: string) =>
	call("POST", "/executor/session/execute", {
		environment: { type: "preset", preset: "DEFAULT" },
		fsId,
		command: { type: "bash", bash: { command } },
	});

test("sessions run commands and keep files between calls", async () => {
	const { fsId } = await (await call("POST", "/executor/session")).json();
	expect(fsId).toMatch(/^[0-9a-f-]{36}$/);

	const first = await (
		await bash(fsId, "echo hi; echo err >&2; echo data > out.txt")
	).json();
	expect(first.executeOutput.commandOutput).toEqual({
		stdout: "hi\n",
		stderr: "err\n",
		exitCode: 0,
	});
	expect(first.executeOutput.executeResult.type).toBe("success");

	const failed = await (await bash(fsId, "exit 3")).json();
	expect(failed.executeOutput.commandOutput.exitCode).toBe(3);

	const listed = await (
		await call("GET", `/executor/session/${fsId}/files`)
	).json();
	expect(listed.files["out.txt"]).toEqual({
		sizeBytes: 5,
		mediaType: "TEXT_PLAIN",
	});

	const read = await (
		await call("POST", `/executor/session/${fsId}/files`, {
			paths: ["out.txt", "nope.txt", "../../etc/passwd"],
		})
	).json();
	expect(read.files).toHaveLength(1);
	expect(Buffer.from(read.files[0].content.binary, "base64").toString()).toBe(
		"data\n",
	);
});

test("uploaded files are visible to python run through the warmed launcher", async () => {
	const { fsId } = await (await call("POST", "/executor/session")).json();
	const upload = await call(
		"PUT",
		`/executor/session/${fsId}/files?path=${encodeURIComponent("Analyst runtime/_analyst_entrypoint.py")}&mediaType=TEXT_X_PYTHON`,
		undefined,
		new TextEncoder().encode(
			"import runpy\nrunpy.run_path('main.py', run_name='__main__')\n",
		),
	);
	expect(upload.status).toBe(204);
	await call(
		"PUT",
		`/executor/session/${fsId}/files?path=main.py&mediaType=TEXT_X_PYTHON`,
		undefined,
		new TextEncoder().encode(
			"print(sum(range(5)))\nopen('result.csv','w').write('a\\n1\\n')\n",
		),
	);
	const out = await (
		await bash(
			fsId,
			"python3-warmed-daemon 'Analyst runtime/_analyst_entrypoint.py'",
		)
	).json();
	expect(out.executeOutput.commandOutput).toEqual({
		stdout: "10\n",
		stderr: "",
		exitCode: 0,
	});
	expect(out.executeOutput.commandOutput.exitCode).toBe(0);
	const listed = await (
		await call("GET", `/executor/session/${fsId}/files`)
	).json();
	expect(listed.files["result.csv"].mediaType).toBe("TEXT_CSV");
});

test("paths cannot escape the session directory", async () => {
	const { fsId } = await (await call("POST", "/executor/session")).json();
	const upload = await call(
		"PUT",
		`/executor/session/${fsId}/files?path=${encodeURIComponent("../escape.txt")}&mediaType=TEXT_PLAIN`,
		undefined,
		new TextEncoder().encode("x"),
	);
	expect(upload.status).toBe(400);
	await bash(fsId, "ln -s /etc/hosts link.txt");
	const read = await (
		await call("POST", `/executor/session/${fsId}/files`, {
			paths: ["link.txt"],
		})
	).json();
	expect(read.files).toHaveLength(0);
	const bad = await call("GET", "/executor/session/not-an-id/files");
	expect(bad.status).toBe(404);
});

test("runaway commands are killed and output is capped", async () => {
	const { fsId } = await (await call("POST", "/executor/session")).json();
	const slow = await (await bash(fsId, "sleep 30")).json();
	expect(slow.executeOutput.executeResult.failed.type).toBe("timedOut");
	const loud = await (
		await bash(fsId, "head -c 3000000 /dev/zero | tr '\\0' a")
	).json();
	expect(loud.executeOutput.commandOutput.stdout.length).toBe(1048576);
	expect(
		loud.executeOutput.executeResult.failed.outputLimitsExceeded.violations,
	).toEqual([{ type: "stdoutTooLarge" }]);
}, 60_000);

test("deleted sessions answer SessionNotFound", async () => {
	const { fsId } = await (await call("POST", "/executor/session")).json();
	expect(
		(await call("POST", "/executor/session/delete", { fsId })).status,
	).toBe(204);
	const gone = await bash(fsId, "true");
	expect(gone.status).toBe(404);
	expect((await gone.json()).errorName).toBe(
		"CodeEnvironmentExecutor:SessionNotFound",
	);
	const stateless = await (
		await call("POST", "/executor/v2/execute", {
			command: { type: "bash", bash: { command: "echo once" } },
		})
	).json();
	expect(stateless.executeOutput.commandOutput.stdout).toBe("once\n");
	const classic = await (await call("POST", "/executor/execute", {
		command: { type: "bash", bash: { command: "printf computed" } },
	})).json();
	expect(classic.executeOutput.commandOutput.stdout).toBe("computed");
	const second = (await (await call("POST", "/executor/session")).json()).fsId;
	expect((await call("POST", "/executor/session/hard-delete", { fsId: second })).status).toBe(204);
	expect((await call("GET", `/executor/session/${second}/files`)).status).toBe(404);
	rmSync(dir, { recursive: true, force: true });
});
