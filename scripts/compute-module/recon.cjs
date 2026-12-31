const { chromium } = require("/srv/fossantir/har/shim-swarm/tools/node_modules/playwright");
const { capToken } = require("../cap-token.cjs");

const base = process.env.BASE || "http://localhost:6227";

(async () => {
	const browser = await chromium.launch();
	const page = await browser.newPage();
	const errors = [];
	const failed = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text().slice(0, 300));
	});
	page.on("requestfailed", (r) => failed.push(`${r.method()} ${r.url()}`));
	page.on("response", (r) => {
		if (r.status() >= 400) failed.push(`${r.status()} ${r.request().method()} ${r.url()}`);
	});

	await page.goto(`${base}/login`);
	const token = await capToken(base);
	await page.evaluate(async (capToken) => {
		const res = await fetch("/login/password", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ capToken, username: "admin", password: "pw-r4-cbm-7731" }),
		});
		if (!res.ok) throw new Error(`login ${res.status}`);
	}, token);

	await page.goto(`${base}/workspace/compass`);
	const setup = await page.evaluate(async () => {
		const call = async (path, method, body) => {
			const res = await fetch(path, {
				method,
				headers: { "Content-Type": "application/json" },
				body: body ? JSON.stringify(body) : undefined,
			});
			const text = await res.text();
			let parsed = text;
			try {
				parsed = JSON.parse(text);
			} catch {}
			return { status: res.status, body: parsed };
		};
		const repo = await call("/artifacts/api/repositories", "PUT", {
			name: `cbm-repo-${Date.now()}`,
			parentCompassRid: "ri.compass.main.folder.proj-demo",
			markings: [],
			classifications: [],
		});
		const created = await call("/contour-backend-multiplexer/api/deployed-apps", "POST", {
			parentFolderRid: "ri.compass.main.folder.proj-demo",
			displayName: `cbm recon ${Date.now()}`,
			telemetrySessionTags: [],
		});
		const rid = created.body.deployedAppRid;
		const put = await call(`/contour-backend-multiplexer/api/deployed-apps/${rid}`, "PUT", {
			computationParameters: {
				type: "computationParamsV1",
				computationParamsV1: {
					authMode: "NONE",
					containers: [
						{
							name: "main",
							image: {
								name: "demo/worker",
								tagOrDigest: { type: "tag", tag: "1.0.0" },
								imagePullMetadata: {
									type: "foundryArtifacts",
									foundryArtifacts: { artifactsRepoRid: repo.body.artifactsRepositoryRid },
								},
							},
							additionalConfig: {
								env: [{ name: "MODE", value: "demo" }],
								resources: [
									{ request: "0.5", limit: "1", resourceType: { type: "cpu", cpu: {} } },
									{ request: "1G", limit: "2G", resourceType: { type: "memory", memory: {} } },
								],
								volumeMounts: [{ volumeName: "conf", mountPath: "/etc/conf" }],
								commands: ["/bin/sh"],
								arguments: ["-c", "echo hi"],
								kubernetesReadinessProbe: {
									type: "execProbe",
									execProbe: { command: ["echo"], timeoutSeconds: 5 },
								},
							},
							telemetrySpec: {
								logFormat: { type: "sls", sls: {} },
								logOutputSource: { type: "stdout", stdout: { includeStderr: true } },
							},
						},
					],
					volumes: [
						{
							name: "conf",
							type: {
								type: "contentDirectory",
								contentDirectory: { files: { "a.txt": { type: "plaintext", plaintext: "hello" } } },
							},
						},
					],
				},
			},
			runtimeParameters: {
				type: "runtimeParamsV1",
				runtimeParamsV1: {
					scalingConfig: { minReplicas: 1, maxReplicas: 2, concurrencyLimit: 1, timeBasedMinMaxReplicaOverrides: [] },
					maxAllowedDurationMinutes: 1440,
					foundryServiceAccess: [],
					networkPolicies: [],
				},
			},
		});
		const read = await call(`/contour-backend-multiplexer/api/deployed-apps/${rid}`, "GET");
		return { repo, rid, put, read };
	});
	console.log("setup", JSON.stringify(setup, null, 1).slice(0, 4000));

	for (const tab of ["configure", "overview", "logs", "metrics"]) {
		errors.length = 0;
		failed.length = 0;
		await page.goto(`${base}/workspace/compute-module/${setup.rid}/${tab}`);
		await page.waitForTimeout(9000);
		const text = await page.locator("body").innerText();
		console.log(`\n===== ${tab} =====`);
		console.log(text.slice(0, 2500));
		console.log("-- errors", errors.slice(0, 8));
		console.log("-- failed", [...new Set(failed)].slice(0, 20));
		await page.screenshot({ path: `/tmp/cbm-${tab}.png`, fullPage: true });
	}
	await browser.close();
})();
