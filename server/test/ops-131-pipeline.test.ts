import { beforeAll, expect, test } from "bun:test";
import { resources } from "../lib/store";
import { dispatch, loadServices } from "../router";
import { handleEddie } from "../services/eddie";

beforeAll(loadServices);

const call = async (method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const response = await dispatch(
		new Request(url, {
			method,
			headers: { "content-type": "application/json" },
			body: value === undefined ? undefined : JSON.stringify(value),
		}),
		url,
		url.pathname,
	);
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	expect(response.status).toBeLessThan(300);
	return response.json();
};

const createProposal = async () => {
	const created = await call("POST", "/pipelines-v2/create-with-initial-display", {
		createRequest: { name: "Proposal operations", parentFolder: "project" },
	});
	const rid = created.pipeline.rid;
	const main = created.initialSandbox.id;
	const branch = await call("POST", `/pipelines-v2/${rid}/sandboxes/create-v3`, {
		name: "proposal branch",
		fromSandbox: main,
	});
	const pushed = await call(
		"POST",
		`/pipelines-v2/${rid}/sandboxes/${branch.sandbox.id}/push`,
		{ display: { datasets: [{ rid: "orders" }] }, message: "change" },
	);
	const response = await call("POST", `/pipelines-v2/${rid}/proposals/create`, {
		proposalDetails: {
			name: "merge orders",
			description: "",
			sourceSandbox: branch.sandbox.id,
			targetSandbox: main,
		},
	});
	return { rid, main, branch: branch.sandbox.id, pushed, proposal: response.proposal };
};

test("pipeline builder settings persist through the ai-fde endpoint", async () => {
	const edgeType = { type: "straight", straight: {} };
	expect((await call("PUT", "/pipeline-builder-settings", { edgeType })).edgeType).toEqual(edgeType);
	expect((await call("GET", "/pipeline-builder-settings")).edgeType).toEqual(edgeType);
});

test("pipeline export latest status reflects a real repository export", async () => {
	const created = await call("POST", "/pipelines-v2/create-with-initial-display", {
		createRequest: { name: "Export status", parentFolder: "project" },
	});
	const repositoryRid = `ri.stemma.main.repository.${crypto.randomUUID()}`;
	const time = new Date().toISOString();
	resources.push({
		rid: repositoryRid,
		name: "export target",
		type: "repository",
		parent: "project",
		createdBy: "test",
		createdAt: time,
		updatedAt: time,
	} as (typeof resources)[number]);
	const exportPath = `/pipeline-export/${created.pipeline.rid}/sandboxes/export`;
	const exportUrl = new URL(`http://localhost/eddie/api${exportPath}`);
	const exported = await handleEddie({
		req: new Request(exportUrl, { method: "POST" }),
		url: exportUrl,
		path: exportUrl.pathname,
		method: "POST",
		body: async () => ({
			sandboxId: created.initialSandbox.id,
			versionId: created.initialSandbox.version,
			exportConfig: {
				type: "authoring",
				authoring: {
					target: {
						type: "existingRepository",
						existingRepository: { repositoryRid, branch: "master" },
					},
				},
			},
		}),
	});
	expect(exported?.status).toBe(200);
	const status = await call(
		"GET",
		`/pipeline-export/${created.pipeline.rid}/sandboxes/export/status/latest`,
	);
	expect(status.success.authoring.repositoryRid).toBe(repositoryRid);
});

test("proposal operations mutate, query, review, reset and merge persisted proposals", async () => {
	const first = await createProposal();
	const base = `/pipelines-v2/${first.rid}/proposals/${first.proposal.id}`;
	expect((await call("GET", `/pipelines-v2/${first.rid}/proposals/${first.proposal.id}/check-status`)).checks.checks[0].deployable.status.type).toBe("success");
	const firstReview = await call("POST", `/pipelines-v2/${first.rid}/proposals/${first.proposal.id}/review`, { decision: "approve" });
	expect(firstReview.review.decision).toBe("approve");
	await call("POST", `/pipelines-v2/${first.rid}/proposals/${first.proposal.id}/review-v2`, { decision: "comment", text: "ship it" });
	await call("POST", `/pipelines-v2/${first.rid}/proposals/${first.proposal.id}/review-v3`, { decision: "approve", source: "test" });
	const events = await call("PUT", `/pipelines-v2/${first.rid}/proposals/${first.proposal.id}/events?limit=10`, {});
	expect(events.events[1].text).toBe("ship it");
	const page = await call("PUT", `/pipelines-v2/${first.rid}/proposals/${first.proposal.id}/events?limit=1`, {});
	expect(page.nextPageToken).toBe("1");
	const nextPage = await call("PUT", `/pipelines-v2/${first.rid}/proposals/${first.proposal.id}/events?limit=1`, { pageToken: page.nextPageToken });
	expect(nextPage.events[0].text).toBe("ship it");
	expect(events.events.map((event: { type: string }) => event.type)).toEqual([
		"reviewed",
		"reviewed",
		"reviewed",
	]);
	expect((await call("POST", `/pipelines-v2/${first.rid}/proposals/${first.proposal.id}/close`, {})).proposal.status.type).toBe("closed");
	expect((await call("POST", `/pipelines-v2/${first.rid}/proposals/${first.proposal.id}/reopen`, {})).proposal.status.type).toBe("open");
	const reset = await call("POST", `/pipelines-v2/${first.rid}/proposals/${first.proposal.id}/reset-to-prior-version`, {
		versionId: first.pushed.newVersionId,
	});
	expect(reset.versionId).toBe(first.pushed.newVersionId);
	expect(reset.proposal.version).not.toBe(first.proposal.version);
	const byCreated = await call(
		"POST",
		`/pipelines-v2/${first.rid}/proposals/by-created-at?limit=10`,
		{ statusKind: "OPEN" },
	);
	expect(byCreated.proposals.map((proposal: { id: string }) => proposal.id)).toContain(first.proposal.id);
	const many = await call("POST", `/pipelines-v2/${first.rid}/proposals/getMany`, {
		proposalIds: [first.proposal.id],
	});
	expect(many.proposals).toHaveLength(1);
	const globalMany = await call("POST", "/pipelines-v2/proposals/getMany", {
		proposalRids: [first.proposal.proposalRid],
	});
	expect(globalMany.proposals[0].pipelineRid).toBe(first.rid);
	const globalBranch = await call(
		"PUT",
		`/pipelines-v2/${first.rid}/proposals/get-proposal-for-global-branch`,
		{ globalBranchRid: "missing" },
	);
	expect(globalBranch.proposal).toBeNull();
	const merged = await call("POST", `/pipelines-v2/${first.rid}/proposals/${first.proposal.id}/merge`, {});
	expect(merged.proposal.status.type).toBe("merged");
	expect(merged.versionId).toBeTruthy();
	expect((await call("GET", `${base}/check-status`)).checks.contributors).toContain(first.proposal.attribution.user);
	const timeline = await call("POST", `/pipelines-v2/${first.rid}/sandboxes/${first.main}/timeline`, {});
	expect(timeline.versions[0].id).toBe(merged.versionId);
});

test("proposal check status reports merge conflicts computed from the two heads", async () => {
	const created = await call("POST", "/pipelines-v2/create-with-initial-display", {
		createRequest: { name: "Conflicting proposal", parentFolder: "project" },
	});
	const rid = created.pipeline.rid;
	const main = created.initialSandbox.id;
	const branch = await call("POST", `/pipelines-v2/${rid}/sandboxes/create-v3`, { name: "left", fromSandbox: main });
	await call("POST", `/pipelines-v2/${rid}/sandboxes/${branch.sandbox.id}/push`, {
		snapshot: { targets: [{ id: "t", mode: "left" }] },
		message: "left",
	});
	await call("POST", `/pipelines-v2/${rid}/sandboxes/${main}/push`, {
		snapshot: { targets: [{ id: "t", mode: "right" }] },
		message: "right",
	});
	const { proposal } = await call("POST", `/pipelines-v2/${rid}/proposals/create`, {
		proposalDetails: { name: "conflict", description: "", sourceSandbox: branch.sandbox.id, targetSandbox: main },
	});
	const status = await call("GET", `/pipelines-v2/${rid}/proposals/${proposal.id}/check-status`);
	const deployable = status.checks.checks[0].deployable;
	expect(deployable.status.type).toBe("failure");
	expect(deployable.unfixableErrors.length).toBeGreaterThan(0);
	const url = new URL(`http://localhost/ai-fde/api/pipelines-v2/${rid}/proposals/${proposal.id}/merge`);
	const refused = await dispatch(
		new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }),
		url,
		url.pathname,
	);
	expect(refused?.status).toBe(409);
});
