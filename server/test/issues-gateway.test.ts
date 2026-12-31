import { expect, test } from "bun:test";
import gateway from "../services/graphql-gateway";

const named = async (name: string, variables: Record<string, unknown> = {}) => {
	const url = new URL("http://localhost/graphql-gateway/api/bulk");
	const response = await gateway.handle({
		req: new Request(url, { method: "POST" }),
		url,
		path: url.pathname,
		method: "POST",
		body: async () => ({ requests: [{ name, variables }] }),
	});
	const event = (await response?.text())?.trim().replace(/^data:/, "");
	return JSON.parse(event ?? "{}").data;
};

const flights = "ri.foundry.main.dataset.flights";
const seeded = "ri.issues.main.issue.seed-1";

test("open issues badge and popover read the issues service", async () => {
	const badge = await named("IssueBadgeData", { rid: flights });
	expect(
		badge.resourceMetadata.openIssues.totalNumberOfResults,
	).toBeGreaterThan(0);
	const popover = await named("IssueBadgePopoverData", { rid: flights });
	const values = popover.resourceMetadata.openIssues.values;
	expect(values.length).toBeGreaterThan(0);
	expect(values.map((v: { rid: string }) => v.rid)).toContain(seeded);
	expect(values[0].title).toBeString();
	expect(values[0].created.time).toBeString();
});

test("create issue mutation shows up in the badge and issue queries", async () => {
	const before = (await named("IssueBadgeData", { rid: flights }))
		.resourceMetadata.openIssues.totalNumberOfResults;
	const created = await named("CreateIssueMutation", {
		title: "gateway created",
		description: "from the report issue dialog",
		assigneeId: "me",
		priority: "HIGH_PRIORITY",
		supportTypeRid: "ri.issues.main.support-type.general",
		linkedResourceRid: flights,
		associatedOrganizations: [],
		timezone: "UTC",
	});
	const rid = created.createIssue.rid;
	expect(rid).toStartWith("ri.issues.main.issue.");
	const after = (await named("IssueBadgeData", { rid: flights }))
		.resourceMetadata.openIssues.totalNumberOfResults;
	expect(after).toBe(before + 1);
	const issue = (await named("IssueQuery", { issueRid: rid })).issue;
	expect(issue.title).toBe("gateway created");
	expect(issue.severity).toBe("HIGH_PRIORITY");
	expect(issue.status).toBe("OPEN");
	expect(issue.hasAssociatedResource).toBe(true);
	expect(issue.linkedResource.rid).toBe(flights);
});

test("issue detail, edit and creation dialogs resolve", async () => {
	const body = await named("IssueBodyQuery", {
		issueRid: seeded,
		currentUserIdForPermissions: "me",
	});
	expect(body.issue.permissionsForUser.canEditIssue).toBe(true);
	expect(body.issue.associatedResource.rid).toBe(flights);
	const edit = await named("EditIssueDialogQuery", { rid: seeded });
	expect(edit.issue.status).toBe("OPEN");
	expect(edit.issue.supportType.rid).toBe(
		"ri.issues.main.support-type.general",
	);
	const dialog = await named("CreateIssueDialogQuery");
	const types = dialog.me.organization.supportTypes;
	expect(types.length).toBe(1);
	expect(
		types[0].issueSeverityDescriptions.map(
			(d: { severity: string }) => d.severity,
		),
	).toEqual(["HIGH_PRIORITY", "MEDIUM_PRIORITY", "LOW_PRIORITY"]);
	expect(
		(await named("CanCreateIssueQuery")).globalPermissions.canCreateIssue,
	).toBe(true);
	const events = await named("IssueEventsQuery", { issueRid: seeded });
	expect(events.issue.events.values).toEqual([]);
	const missing = await named("IssueQuery", {
		issueRid: "ri.issues.main.issue.none",
	});
	expect(missing.issue).toBeNull();
});

test("create issue dialog assignee organization marking resolves a real org", async () => {
	const dialog = await named("CreateIssueDialogQuery");
	const marking = dialog.me.organization.marking;
	expect(marking.organization.rid).toBeString();
	expect(marking.organization.rid).not.toBeNull();
	const principals = await named("SinglePrincipalSelectorSearchQuery", {
		filter: { principalTypes: ["USER", "GROUP"], requireContactDetails: false },
		query: "admin",
	});
	const admin = principals.principals.values.find(
		(v: { username?: string }) => v.username === "admin",
	);
	expect(admin.organization.marking.organization.rid).toBe(marking.organization.rid);
});
