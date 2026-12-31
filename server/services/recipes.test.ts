import { beforeAll, describe, expect, test } from "bun:test";

process.env.FOSSANTIR_PG ??=
	"postgres://fossantir:fossantir@127.0.0.1:5433/fossantir_r9_approvals-app-workflow-automation-helper";

const { migrate, pg } = await import("../db");
await migrate();
await pg`delete from kv where namespace = 'recipes'`;
const { default: svc, fireDatasetUpdate, tickRecipes } = await import("./recipes");
const { listNotifications } = await import("./notifications");

const call = async (method: string, path: string, body?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const req = new Request(url, {
		method,
		...(body !== undefined
			? {
					body: JSON.stringify(body),
					headers: { "content-type": "application/json" },
				}
			: {}),
	});
	const res = await svc.handle({
		req,
		url,
		path: url.pathname,
		method,
		body: () => req.json().catch(() => ({})),
	});
	if (!res) return { status: 0, body: undefined };
	const text = await res.text();
	return { status: res.status, body: text ? JSON.parse(text) : undefined };
};

const dataset = "ri.foundry.main.dataset.11111111-1111-1111-1111-111111111111";
const contour = "ri.contour.main.analysis.22222222-2222-2222-2222-222222222222";

const request = (name: string) => ({
	associatedResources: [],
	creationResource: { rid: contour, type: "CONTOUR_DASHBOARD" },
	description: "weekly",
	name,
	schedule: {
		type: "timeBased",
		timeBased: {
			type: "repeating",
			repeating: [
				{
					cadence: {
						type: "weekBased",
						weekBased: { dayOfWeek: "MONDAY", timesOfDay: ["09:00:00"] },
					},
					start: new Date().toISOString(),
					zoneDisplayString: "UTC",
				},
			],
		},
	},
	units: [
		{
			type: "email",
			email: {
				attachmentFormatOption: "PDF",
				attachments: [{ type: "contourDashboard", contourDashboard: { id: contour } }],
				body: [
					{ type: "paragraph", paragraph: { text: "hi <b>" } },
					{ type: "button", button: { link: "http://x", text: "Open" } },
				],
				recipients: ["78cdaabc-5f0d-49d8-a4c1-5251f635f027"],
				subject: "Report",
			},
		},
		{
			type: "datasetPreview",
			datasetPreview: { dataset: { rid: dataset, branch: "master" }, previewColumns: [] },
		},
	],
});

describe("recipes service", () => {
	let rid = "";

	beforeAll(async () => {
		const res = await call("PUT", "/recipes/api/workflow/create", request("first"));
		expect(res.status).toBe(200);
		rid = res.body.workflow.rid;
	});

	test("capabilities and allowed organizations", async () => {
		expect((await call("GET", "/recipes/api/recipeCapabilities")).body.capabilities).toContain("EMAIL_DATA");
		const orgs = await call("GET", "/recipes/api/workflow/allowedOrganizations");
		expect(orgs.body.enabled).toBe(false);
		expect(Array.isArray(orgs.body.allowedOrganizationRids)).toBe(true);
	});

	test("create returns a workflow view with derived metadata", async () => {
		const res = await call("GET", `/recipes/api/workflow/${rid}`);
		expect(res.status).toBe(200);
		const { workflow, isMuted, isSubscriber, isExpired } = res.body;
		expect(rid.startsWith("ri.recipes.main.workflow.")).toBe(true);
		expect(workflow.metadata.name).toBe("first");
		expect(workflow.metadata.isPublic).toBe(false);
		expect(workflow.metadata.isPaused).toBe(false);
		expect(workflow.metadata.author).toBe("78cdaabc-5f0d-49d8-a4c1-5251f635f027");
		expect(workflow.metadata.associatedResources.map((r: { rid: string }) => r.rid).sort()).toEqual([contour, dataset].sort());
		expect(workflow.units).toHaveLength(2);
		expect({ isMuted, isSubscriber, isExpired }).toEqual({ isMuted: false, isSubscriber: true, isExpired: false });
	});

	test("create rejects invalid requests", async () => {
		const res = await call("PUT", "/recipes/api/workflow/create", { ...request(""), name: "" });
		expect(res.status).toBe(400);
		expect(res.body.errorCode).toBe("INVALID_ARGUMENT");
	});

	test("searchWorkflows filters by associated resource terms and wildcard", async () => {
		const terms = await call("POST", "/recipes/api/searchWorkflows", {
			from: 0,
			size: 1000,
			query: { type: "terms", terms: { field: "associatedResources", values: [contour] } },
		});
		expect(terms.body.hits.map((h: { workflow: { rid: string } }) => h.workflow.rid)).toEqual([rid]);
		const wildcard = await call("POST", "/recipes/api/searchWorkflows", {
			from: 0,
			size: 1000,
			query: { type: "wildcard", wildcard: { field: "associatedResources", value: "ri.foundry.*.dataset.*" } },
		});
		expect(wildcard.body.hits).toHaveLength(1);
		const none = await call("POST", "/recipes/api/searchWorkflows", {
			from: 0,
			size: 1000,
			query: { type: "terms", terms: { field: "associatedResources", values: ["ri.other"] } },
		});
		expect(none.body.hits).toHaveLength(0);
	});

	test("my workflows and batch view", async () => {
		expect((await call("GET", "/recipes/api/workflow/me")).body.map((v: { workflow: { rid: string } }) => v.workflow.rid)).toContain(rid);
		const batch = await call("POST", "/recipes/api/workflow/view/batch", [rid, "ri.recipes.main.workflow.missing"]);
		expect(batch.body).toHaveLength(1);
	});

	test("edit updates name and units", async () => {
		const req = request("renamed");
		req.units = [req.units[0]];
		const res = await call("PUT", `/recipes/api/workflow/${rid}/edit`, req);
		expect(res.status).toBe(200);
		expect(res.body.workflow.metadata.name).toBe("renamed");
		expect(res.body.workflow.metadata.associatedResources.map((r: { rid: string }) => r.rid)).toEqual([contour]);
		expect(res.body.workflow.metadata.creationTime).toBeTruthy();
	});

	test("mute, pause and make public round-trip", async () => {
		expect((await call("GET", `/recipes/api/workflow/${rid}/mute`)).status).toBe(204);
		expect((await call("GET", `/recipes/api/workflow/${rid}`)).body.isMuted).toBe(true);
		await call("GET", `/recipes/api/workflow/${rid}/unmute`);
		expect((await call("GET", `/recipes/api/workflow/${rid}`)).body.isMuted).toBe(false);
		await call("PUT", `/recipes/api/workflow/${rid}/pauseWorkflow`);
		expect((await call("GET", `/recipes/api/workflow/${rid}`)).body.workflow.metadata.isPaused).toBe(true);
		await call("PUT", `/recipes/api/workflow/${rid}/unpauseWorkflow`);
		expect((await call("GET", `/recipes/api/workflow/${rid}`)).body.workflow.metadata.isPaused).toBe(false);
		await call("PUT", `/recipes/api/workflow/${rid}/makePublic`);
		expect((await call("GET", `/recipes/api/workflow/${rid}`)).body.workflow.metadata.isPublic).toBe(true);
	});

	test("execute records run history via the client's worfklow path", async () => {
		expect((await call("GET", `/recipes/api/worfklow/${rid}/execute`)).status).toBe(204);
		const runs = await call("POST", "/recipes/api/workflow/batch/runHistory", { rids: [rid] });
		const history = runs.body.historiesByRid[rid];
		expect(history).toHaveLength(1);
		expect(history[0].status).toEqual({ type: "success", success: { exceptions: [] } });
		expect(typeof history[0].timestamp).toBe("string");
		const changes = await call("GET", `/recipes/api/workflow/${rid}/changeHistory`);
		expect(changes.body.map((c: { type: string }) => c.type)).toContain("created");
	});

	test("execute delivers an in-app notification to each recipient", async () => {
		const before = listNotifications().filter((n) => n.notification.type === "recipes:notification:v1").length;
		await call("GET", `/recipes/api/worfklow/${rid}/execute`);
		const after = listNotifications().filter((n) => n.notification.type === "recipes:notification:v1");
		expect(after.length).toBe(before + 1);
		expect(after[0].notification.arguments.workflowId).toBe(rid);
		expect(after[0].notification.arguments.data).toEqual({ title: "Report", bodyText: "hi <b>", buttonParameters: { buttonLink: "http://x", buttonText: "Open" } });
	});

	test("paused recipes record a skipped run and deliver nothing", async () => {
		await call("PUT", `/recipes/api/workflow/${rid}/pauseWorkflow`);
		const before = listNotifications().length;
		await call("GET", `/recipes/api/worfklow/${rid}/execute`);
		expect(listNotifications().length).toBe(before);
		const runs = (await call("GET", `/recipes/api/workflow/${rid}/runHistory`)).body;
		expect(runs[0].status.type).toBe("skipped");
		await call("PUT", `/recipes/api/workflow/${rid}/unpauseWorkflow`);
	});

	test("weekly schedules fire once when their time passes", async () => {
		const monday = new Date("2030-01-07T09:00:30Z");
		const created = await call("PUT", "/recipes/api/workflow/create", {
			...request("scheduled"),
			schedule: {
				type: "timeBased",
				timeBased: {
					type: "repeating",
					repeating: [
						{
							cadence: { type: "weekBased", weekBased: { dayOfWeek: "MONDAY", timesOfDay: ["09:00:00"] } },
							start: "2030-01-01T00:00:00Z",
							zoneDisplayString: "UTC",
						},
					],
				},
			},
		});
		const srid = created.body.workflow.rid;
		await tickRecipes(new Date("2030-01-07T08:00:00Z"));
		expect((await call("GET", `/recipes/api/workflow/${srid}/runHistory`)).body).toHaveLength(0);
		await tickRecipes(monday);
		await tickRecipes(new Date("2030-01-07T09:10:00Z"));
		expect((await call("GET", `/recipes/api/workflow/${srid}/runHistory`)).body).toHaveLength(1);
		await call("DELETE", `/recipes/api/workflow/${srid}`);
	});

	test("dataset update triggers fire on transaction commit", async () => {
		const created = await call("PUT", "/recipes/api/workflow/create", {
			...request("on update"),
			schedule: {
				type: "eventBased",
				eventBased: { type: "datasetUpdate", datasetUpdate: { datasetRid: dataset, branch: "master" } },
			},
		});
		const erid = created.body.workflow.rid;
		expect(await fireDatasetUpdate(dataset)).toBe(1);
		expect(await fireDatasetUpdate(dataset, { branch: "dev" })).toBe(0);
		expect(await fireDatasetUpdate(dataset, { branch: "master" })).toBe(1);
		const runs = (await call("GET", `/recipes/api/workflow/${erid}/runHistory`)).body;
		expect(runs).toHaveLength(2);
		await call("DELETE", `/recipes/api/workflow/${erid}`);
	});

	test("email preview escapes content", async () => {
		const res = await call("PUT", "/recipes/api/preview/email", request("x").units[0].email);
		expect(res.body.content).toContain("hi &lt;b&gt;");
		expect(res.body.content).toContain("Report");
	});

	test("persists to kv", async () => {
		await Bun.sleep(50);
		const row = await pg`select value from kv where namespace = 'recipes' and key = 'workflows'`;
		expect(Object.keys(row[0].value)).toContain(rid);
	});

	test("delete removes the workflow", async () => {
		expect((await call("DELETE", `/recipes/api/workflow/${rid}`)).status).toBe(204);
		expect((await call("GET", `/recipes/api/workflow/${rid}`)).status).toBe(404);
	});
});
