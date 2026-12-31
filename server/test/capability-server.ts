import { mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { freePort } from "./free-port";

export const capabilityServer = async () => {
	const port = freePort();
	const origin = `http://127.0.0.1:${port}`;
	mkdirSync(".local", { recursive: true });
	const log = join(process.cwd(), `.local/capability-server-${port}.log`);
	const output = openSync(log, "a");
	const child = Bun.spawn(["bun", "run", "server/index.ts"], {
		env: { ...process.env, PORT: port, HOST: "127.0.0.1", FOSSANTIR_FETCH_HOST: "", FOSSANTIR_ADMIN_USERNAME: "admin", FOSSANTIR_ADMIN_PASSWORD: "password123" },
		stdout: output,
		stderr: output,
	});
	const deadline = Date.now() + Number(process.env.TEST_SERVER_BOOT_MS ?? 170_000);
	let ready = false;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error(await Bun.file(log).text());
		if (await fetch(`${origin}/login/methods`).then((r) => r.ok, () => false)) {
			ready = true;
			break;
		}
		await Bun.sleep(100);
	}
	if (!ready) {
		child.kill();
		await child.exited;
		throw new Error(`capability server did not start: ${log}`);
	}
	return {
		origin,
		stop: async () => {
			child.kill();
			await child.exited;
		},
	};
};
