import { expect, test } from "bun:test";
import { byRid, resources } from "../lib/store";
import marketplaceInstall, {
	allJobDrafts,
	installationByRid,
	installationResource,
	installationsOf,
	jobDraftByRid,
	removeInstallation,
} from "../services/marketplace-install";
import { resolveQuery } from "../services/graphql-gateway";
import notepad from "../services/notepad";
import vertex from "../services/vertex";
import { kvGet } from "../db";

const call = async (path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost/marketplace/api${path}`);
	const response = await marketplaceInstall.handle({
		req: new Request(url, { method }),
		url,
		path: url.pathname,
		method,
		body: async () => payload,
	});
	if (!response) throw new Error(`Unhandled ${path}`);
	return { status: response.status, data: await response.json() };
};

test("installing an example creates a project with prefixed datasets, a graph and a map", async () => {
	const installed = await call("/block-set-installation/install", "POST", {
		createNewInstallations: {
			one: {
				targetLocation: {
					compass: {
						newProjectOrExistingFolder: {
							type: "newProject",
							newProject: { id: "p1" },
						},
					},
				},
				targetState: {
					targetVersion: {
						marketplaceRid:
							"ri.marketplace.main.marketplace.aipnow-reference-resources",
						blockSetVersionId: "flight-tracker-starter-1",
					},
					resolvedInputShapesV2: {
						prefix: {
							value: {
								type: "manuallyProvided",
								manuallyProvided: {
									resolvedShape: {
										type: "installPrefix",
										installPrefix: { prefix: "flight-demo" },
									},
								},
							},
						},
					},
				},
			},
		},
		createProjects: {
			p1: { namespaceRid: "ri.compass.main.folder.home", projectName: "" },
		},
	});
	expect(installed.status).toBe(200);
	const jobRid = installed.data.result.jobSubmitted.jobRid as string;
	const job = await call(`/block-set-installation/jobs/${jobRid}`, "GET");
	expect(job.data.status.type).toBe("success");
	const [installation] = installationsOf("flight-tracker-starter");
	const project = byRid(installation.projectRid);
	expect(project?.type).toBe("compass-project");
	const children = resources.filter((item) => item.parent === project?.rid);
	expect(children.filter((item) => item.type === "dataset")).toHaveLength(2);
	expect(children.some((item) => item.name === "flight-demo-flights")).toBe(true);
	expect(children.some((item) => item.name === "flight-demo-airports")).toBe(true);
	expect(children.some((item) => item.type === "vertex-graph")).toBe(true);
	expect(children.some((item) => item.type === "opus-map")).toBe(true);
	const metadata = await call(
		`/block-set-installation/metadata/${installation.rid}`,
		"GET",
	);
	expect(metadata.data.blockSetId).toBe("flight-tracker-starter");
	const mapRid = children.find((item) => item.type === "opus-map")?.rid ?? "";
	const map = await kvGet<{
		layers: Record<string, { data: Record<string, unknown> }>;
	}>("opus-map", mapRid);
	expect(Object.keys(map?.layers ?? {}).sort()).toEqual(["airports", "flights"]);
	expect(JSON.stringify(map?.layers.airports.data)).toContain('"label":"JFK"');
	expect(JSON.stringify(map?.layers.flights.data)).toContain("FA116 BOS-SEA");
	const graphRid =
		children.find((item) => item.type === "vertex-graph")?.rid ?? "";
	const url = new URL(
		`http://localhost/opus-server/api/graph/v2/graph/${graphRid}`,
	);
	const response = await vertex.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => undefined,
	});
	const text = JSON.stringify(await response?.json());
	expect(text).toContain("ri.phonograph2-objects.main.object.airports.JFK");
	expect(text).toContain("flight-origin-airport");
});

test("installing the notepad example creates a notepad document with its contents", async () => {
	const installed = await call("/block-set-installation/install", "POST", {
		createNewInstallations: {
			one: {
				targetLocation: {
					compass: {
						newProjectOrExistingFolder: {
							type: "newProject",
							newProject: { id: "p1" },
						},
					},
				},
				targetState: {
					targetVersion: {
						marketplaceRid:
							"ri.marketplace.main.marketplace.aipnow-reference-resources",
						blockSetVersionId: "notepad-customer-briefing-1",
					},
				},
			},
		},
		createProjects: {
			p1: { namespaceRid: "ri.compass.main.folder.home", projectName: "" },
		},
	});
	expect(installed.status).toBe(200);
	const [installation] = installationsOf("notepad-customer-briefing");
	const children = resources.filter(
		(item) => item.parent === installation.projectRid,
	);
	const notepadResource = children.find((item) => item.type === "notepad");
	expect(notepadResource?.name).toBe("Customer briefing");
	const url = new URL(
		`http://localhost/notepad/api/notepad/${notepadResource?.rid}`,
	);
	const response = await notepad.handle({
		req: new Request(url),
		url,
		path: url.pathname,
		method: "GET",
		body: async () => undefined,
	});
	const stored = await response?.json();
	const contents = JSON.parse(stored.contents);
	expect(contents[0]).toMatchObject({
		type: "heading-one",
		children: [{ text: "Customer briefing" }],
	});
	expect(contents.some((node: { type: string }) => node.type === "flat-list")).toBe(
		true,
	);
	const job = resolveQuery(
		"query InstallationJobDetailsQuery($installJobRid: RID!) { job: marketplaceInstallationJob(installJobRid: $installJobRid) { associatedInstallations { rid productVersion { product { id } } } granularJobDetails { installationShapeStatuses { shapeStatuses { finished { builds { buildV2 { rid } } } } } } } }",
		{ installJobRid: installation.jobRid },
	) as Record<string, any>;
	expect(job.job.associatedInstallations[0].rid).toBe(installation.rid);
	expect(
		job.job.associatedInstallations[0].productVersion.product.id,
	).toBe("notepad-customer-briefing");
	expect(
		job.job.granularJobDetails.installationShapeStatuses[0].shapeStatuses
			.finished.builds,
	).toEqual([]);
});

const registerFlight = async () => {
	const registered = await call("/block-set-installation/register", "POST", {
		marketplaceRid: "ri.marketplace.main.marketplace.demo",
		blockSetId: "flight-operations",
		installLocation: {
			compass: { compassFolderRid: "ri.compass.main.folder.proj-demo" },
		},
		installationSuffix: "ops",
	});
	expect(registered.status).toBe(200);
	return registered.data.installationRid as string;
};

test("registering installations and job drafts persists drafts until submit or delete", async () => {
	const installationRid = await registerFlight();
	expect(installationByRid(installationRid)?.isDraftOnly).toBe(true);
	const created = await call("/installation-job-draft", "POST", {
		installations: [{ installationRid }],
	});
	const draftRid = created.data.jobDraftRid as string;
	expect(allJobDrafts().some((draft) => draft.rid === draftRid)).toBe(true);
	const unresolved = await call(
		`/installation-job-draft/${draftRid}/unresolved`,
		"GET",
	);
	expect(unresolved.data.draft.installations[0].installationRid).toBe(
		installationRid,
	);
	const copy = await call(`/installation-job-draft/${draftRid}/copy`, "POST", {});
	expect(copy.status).toBe(200);
	const submit = await call(
		`/installation-job-draft/${draftRid}/submit`,
		"POST",
		{},
	);
	expect(submit.status).toBe(200);
	expect(installationByRid(installationRid)?.isDraftOnly).toBe(false);
	const removed = await call(`/installation-job-draft/${draftRid}`, "DELETE");
	expect(removed.status).toBe(200);
	expect(jobDraftByRid(draftRid)).toBeUndefined();
	const missing = await call(
		`/installation-job-draft/${draftRid}/unresolved`,
		"GET",
	);
	expect(missing.status).toBe(404);
	const uninstall = await call(
		`/block-set-installation/${installationRid}/uninstall`,
		"POST",
		{},
	);
	expect(uninstall.status).toBe(200);
	expect(installationByRid(installationRid)).toBeUndefined();
});

test("installation resources resolve for the compass resource lookup", async () => {
	const installationRid = await registerFlight();
	const resource = installationResource(installationRid);
	expect(resource?.parent).toBe("ri.compass.main.folder.proj-demo");
	expect(resource?.name).toContain("(ops)");
	expect(installationResource("ri.marketplace.main.installation.none")).toBeUndefined();
	await removeInstallation(installationRid);
});

test("project mutability capabilities use the shape the client reads", async () => {
	const result = await call(
		"/block-installation/v2/projects/ri.compass.main.folder.proj-demo/mutability-capabilities",
		"GET",
	);
	expect(result.data.canSetProjectMutability.type).toBe("allowed");
});

test("block installation jobs batchGet returns the status map the foundry rules page reads", async () => {
	const installationRid = await registerFlight();
	const [installation] = installationsOf("flight-tracker-starter");
	const listed = await call("/block-installation/v2/jobs", "GET");
	const ids = listed.data.jobs.map((job: { rid: string }) => job.rid);
	expect(ids).toContain(installation.jobRid);
	const result = await call("/block-installation/v2/jobs/batchGet", "POST", {
		jobRids: [installation.jobRid, "ri.marketplace.main.job.none"],
	});
	expect(Object.keys(result.data.jobs)).toEqual([installation.jobRid]);
	expect(result.data.jobs[installation.jobRid].status.type).toBe("success");
	await removeInstallation(installationRid);
});
