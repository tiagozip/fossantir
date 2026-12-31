import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { kvSet, pg } from "../db";
import bootvisor, { aiFdeBootvisorDownload } from "../services/bootvisor-download";
import token, { aiFdeBootvisorToken } from "../services/bootvisor-token";

const call = async (service: typeof bootvisor, path: string) => {
	const url = new URL(`http://localhost${path}`);
	const response = await service.handle({ req: new Request(url), url, path: url.pathname, method: "GET", body: async () => ({}) });
	return response as Response;
};

test("bootvisor secrets are single use, expire, and serve the configured archive", async () => {
	const dir = mkdtempSync(join(tmpdir(), "bootvisor-"));
	const linux = join(dir, "agent.tgz");
	const windows = join(dir, "agent.zip");
	writeFileSync(linux, "linux-archive");
	writeFileSync(windows, "windows-archive");
	process.env.FOSSANTIR_BOOTVISOR_LINUX_ARCHIVE = linux;
	process.env.FOSSANTIR_BOOTVISOR_WINDOWS_ARCHIVE = windows;
	const agent = `ri.magritte.main.agent.${crypto.randomUUID()}`;
	await kvSet("magritte-coordinator", "agents", [{ rid: agent }]);
	try {
		expect((await call(bootvisor, "/magritte-coordinator/api/bootvisor/missing/secret/url")).status).toBe(404);
		const issued = await (await call(bootvisor, `/magritte-coordinator/api/bootvisor/${agent}/secret/url`)).json();
		const secret = issued.url.split("/").at(-1);
		const first = await call(bootvisor, `/magritte-coordinator/api/create-bootvisor/secret/download/${secret}`);
		expect(first.status).toBe(200);
		expect(await first.text()).toBe("linux-archive");
		expect((await call(bootvisor, `/magritte-coordinator/api/create-bootvisor/secret/download/${secret}`)).status).toBe(404);
		const winIssued = await (await call(bootvisor, `/magritte-coordinator/api/bootvisor/${agent}/secret/url`)).json();
		const winSecret = winIssued.url.split("/").at(-1);
		expect(await (await call(bootvisor, `/magritte-coordinator/api/create-bootvisor/secret/download-windows/${winSecret}`)).text()).toBe("windows-archive");
		const second = await (await call(aiFdeBootvisorDownload, `/ai-fde/api/bootvisor/${agent}/secret/url`)).json();
		expect(new URL(second.url).pathname.startsWith("/ai-fde/api/create-bootvisor/secret/download/")).toBe(true);
		const windowsPath = new URL(second.url).pathname.replace("/download/", "/download-windows/");
		expect(await (await call(aiFdeBootvisorDownload, windowsPath)).text()).toBe("windows-archive");
		const expired = await (await call(bootvisor, `/magritte-coordinator/api/bootvisor/${agent}/secret/url`)).json();
		const expiredSecret = expired.url.split("/").at(-1);
		await pg`update bootvisor_download_secrets set expires_at = now() - interval '1 second' where agent_id = ${agent}`;
		expect((await call(bootvisor, new URL(expired.url).pathname)).status).toBe(404);
		expect(secret).not.toBe(expiredSecret);
		const first_token = await (await call(aiFdeBootvisorToken, `/ai-fde/api/bootvisor/${agent}/token`)).json();
		const second_token = await (await call(token, `/magritte-coordinator/api/bootvisor/${agent}/token`)).json();
		expect(first_token.token).not.toBe(second_token.token);
		delete process.env.FOSSANTIR_BOOTVISOR_LINUX_ARCHIVE;
		const unconfigured = await (await call(bootvisor, `/magritte-coordinator/api/bootvisor/${agent}/secret/url`)).json();
		const failure = await call(bootvisor, new URL(unconfigured.url).pathname);
		expect(failure.status).toBe(500);
		expect((await failure.json()).errorName).toBe("Default:FailedPrecondition");
	} finally {
		rmSync(dir, { recursive: true, force: true });
		await pg`delete from bootvisor_download_secrets where agent_id = ${agent}`;
	}
});
