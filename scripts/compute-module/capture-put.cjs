const { chromium } = require("/srv/fossantir/har/shim-swarm/tools/node_modules/playwright");
const { capToken } = require("../cap-token.cjs");

const base = process.env.BASE || "http://localhost:6227";

(async () => {
	const browser = await chromium.launch();
	const page = await browser.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text().slice(0, 200));
	});
	const puts = [];
	page.on("request", (r) => {
		if (r.method() === "PUT" && r.url().includes("/deployed-apps/"))
			puts.push({ url: r.url(), body: r.postData() });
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
			try {
				return { status: res.status, body: JSON.parse(text) };
			} catch {
				return { status: res.status, body: text };
			}
		};
		const repo = await call("/artifacts/api/repositories", "PUT", {
			name: `cbm-repo-${Date.now()}`,
			parentCompassRid: "ri.compass.main.folder.proj-demo",
			markings: [],
			classifications: [],
		});
		const created = await call("/contour-backend-multiplexer/api/deployed-apps", "POST", {
			parentFolderRid: "ri.compass.main.folder.proj-demo",
			displayName: `cbm put ${Date.now()}`,
			telemetrySessionTags: [],
		});
		const rid = created.body.deployedAppRid;
		await call(`/contour-backend-multiplexer/api/deployed-apps/${rid}`, "PUT", {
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
								commands: [],
								arguments: [],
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
		return { rid, repoRid: repo.body.artifactsRepositoryRid };
	});
	console.log("setup", JSON.stringify(setup));

	await page.goto(`${base}/workspace/compute-module/${setup.rid}/configure`);
	await page.waitForTimeout(9000);

	const issue = await page
		.locator("text=/issue detected/")
		.first()
		.textContent()
		.catch(() => null);
	console.log("issue banner:", issue);

	const saveButton = page.locator("button:has-text('Save')").last();
	console.log("save enabled:", await saveButton.isEnabled().catch(() => "n/a"));

	const numbers = page.locator("input[type='number']");
	const count = await numbers.count();
	console.log("number inputs:", count);
	for (let i = 0; i < Math.min(count, 4); i += 1) {
		console.log(i, await numbers.nth(i).inputValue().catch(() => "?"));
	}
	if (count > 1) {
		await numbers.nth(1).fill("3");
		await page.waitForTimeout(1500);
	}
	await saveButton.click({ timeout: 5000 }).catch((e) => console.log("click fail", e.message));
	await page.waitForTimeout(6000);

	console.log("PUTs captured:", puts.length);
	for (const p of puts) {
		console.log(p.url);
		try {
			console.log(JSON.stringify(JSON.parse(p.body), null, 1));
		} catch {
			console.log(p.body);
		}
	}
	console.log("errors", errors.slice(0, 10));
	const text = await page.locator("body").innerText();
	console.log(text.slice(text.indexOf("Execution mode")).slice(0, 1500));
	await browser.close();
})();
