import { expect, test } from "bun:test";
import { cdmPublishRequestRedirect, legacyDataIntegrationRedirect } from "../lib/legacy-route";

test("cdm publish request deep links open the approvals task page", () => {
	expect(
		cdmPublishRequestRedirect("/workspace/cdm-app/publish-requests/ri.approvals.main.task.1"),
	).toBe("/workspace/approvals-app/task/ri.approvals.main.task.1");
	expect(cdmPublishRequestRedirect("/workspace/cdm-app/publish-requests/")).toBeUndefined();
	expect(cdmPublishRequestRedirect("/workspace/cdm-app/")).toBeUndefined();
});

test("legacy data-integration deep links map to the current app routes", () => {
	expect(
		legacyDataIntegrationRedirect(
			"/workspace/data-integration/job-tracker/builds/ri.foundry.main.build.1",
		),
	).toBe("/workspace/job-tracker/builds/ri.foundry.main.build.1");
	expect(
		legacyDataIntegrationRedirect("/workspace/data-integration/builder/ri.x.y"),
	).toBe("/workspace/builder/ri.x.y");
	expect(
		legacyDataIntegrationRedirect(
			"/workspace/data-integration/code/repos/r1/commits/abc",
		),
	).toBe("/workspace/code/repos/r1/commits/abc");
	expect(
		legacyDataIntegrationRedirect("/workspace/data-integration/dataset/create-media"),
	).toBe("/workspace/dataset/create-media");
	expect(legacyDataIntegrationRedirect("/workspace/data-integration/code")).toBe(
		"/workspace/code",
	);
});

test("unknown legacy paths and other routes are left alone", () => {
	expect(legacyDataIntegrationRedirect("/workspace/data-integration")).toBeUndefined();
	expect(legacyDataIntegrationRedirect("/workspace/data-integration/")).toBeUndefined();
	expect(legacyDataIntegrationRedirect("/workspace/data-integration/foo/1")).toBeUndefined();
	expect(legacyDataIntegrationRedirect("/workspace/builder/1")).toBeUndefined();
});
