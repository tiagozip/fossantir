import { expect, test } from "bun:test";
import { pg } from "../db";
import comments from "../services/comments";
import issues, { openIssue } from "../services/issues";

const call = async (
	method: string,
	path: string,
	payload: unknown = undefined,
) => {
	const url = new URL(`http://localhost${path}`);
	const res = await issues.handle({
		path: url.pathname,
		url,
		method,
		req: new Request(url, { method }),
		body: async () => payload,
	});
	expect(res).toBeDefined();
	return { status: res?.status ?? 0, data: await res?.json() };
};

test("issues persist and expose Conjure IssueService fields", async () => {
	await pg`select 1`;
	const issue = openIssue({
		title: "persistent issue",
		linkedResourceRid: "ri.foundry.main.dataset.flights",
	});
	expect(issue.title).toBe("persistent issue");
	expect(issue.archived).toBe(false);
	expect(issue.severity).toBe("MEDIUM_PRIORITY");
	expect(issue.status).toBe("OPEN");
	expect(issue.assignees).toEqual([{ type: "user", user: issue.reporterId }]);
	expect(issue.attribution.userId).toBe(issue.reporterId);
	expect(issue.lastUpdateAttribution.userId).toBe(issue.reporterId);
	expect(issue.latestRecordId).toBe(1);
	expect(issue.metadata).toEqual({
		type: "data",
		data: {
			buildId: null,
			dataLocator: {
				branchId: "master",
				datasetRid: "ri.foundry.main.dataset.flights",
				endTransactionRid: null,
				schemaVersionId: null,
			},
			columnNames: [],
		},
	});

	const getRes = await call("GET", `/issues/api/issues/${issue.rid}`);
	expect(getRes.status).toBe(200);
	expect(getRes.data.rid).toBe(issue.rid);
	expect(getRes.data.metadata.type).toBe("data");

	const summaryRes = await call(
		"GET",
		`/issues/api/issues/${issue.rid}/full-summary`,
	);
	expect(summaryRes.status).toBe(200);
	expect(summaryRes.data.issue.rid).toBe(issue.rid);
	expect(summaryRes.data.records.length).toBeGreaterThanOrEqual(1);
	expect(Array.isArray(summaryRes.data.resolvedReferences)).toBe(true);

	const updateRes = await call("PUT", `/issues/api/issues/${issue.rid}`, {
		status: "ACKNOWLEDGED",
		severity: "HIGH_PRIORITY",
		addAssignees: [{ type: "group", group: "group-support" }],
	});
	expect(updateRes.status).toBe(200);
	expect(updateRes.data.status).toBe("ACKNOWLEDGED");
	expect(updateRes.data.severity).toBe("HIGH_PRIORITY");
	expect(updateRes.data.assignees).toContainEqual({
		type: "group",
		group: "group-support",
	});
	expect(updateRes.data.records.length).toBe(3);

	const batchRes = await call("POST", "/issues/api/batch/issues", {
		issueRids: [issue.rid],
	});
	expect(batchRes.status).toBe(200);
	expect(batchRes.data.issues[0].rid).toBe(issue.rid);
	expect(batchRes.data[issue.rid].title).toBe("persistent issue");
	const bulk = await call("PUT", "/issues/api/batch/issues", { updates: { [issue.rid]: { status: "CLOSED" } } });
	expect(bulk.status).toBe(200);
	expect(bulk.data.updatedRecords[issue.rid]).toHaveLength(1);
	expect((await call("GET", `/issues/api/issues/${issue.rid}`)).data.status).toBe("CLOSED");

	await new Promise((r) => setTimeout(r, 500));
	const saved =
		await pg`select value from kv where namespace = 'issues' and key = 'state'`;
	expect(saved.length).toBe(1);

	const value = saved[0].value;
	expect(value.issues[issue.rid].title).toBe("persistent issue");
});

test("search service filters, sorts and aggregates issues", async () => {
	await pg`select 1`;
	const first = openIssue({
		title: "search target alpha",
		severity: "HIGH_PRIORITY",
	});
	const second = openIssue({
		title: "search target beta",
		severity: "LOW_PRIORITY",
	});

	const searchRes = await call("POST", "/issues/api/search/issues/v2/search", {
		filters: [{ type: "text", text: { queries: ["search target"] } }],
		sort: { field: "SEVERITY", direction: "DESC" },
		count: 40,
		from: 0,
	});
	expect(searchRes.status).toBe(200);
	const rids = searchRes.data.hits.map((h: { value: { rid: string } }) =>
		h.value.rid,
	);
	expect(rids.indexOf(first.rid)).toBeLessThan(rids.indexOf(second.rid));
	expect(searchRes.data.hitCount).toBeGreaterThanOrEqual(2);

	const statusRes = await call(
		"POST",
		"/issues/api/search/issues/v2/search",
		{
			filters: [
				{ type: "status", status: { include: ["OPEN"], type: "include" } },
			],
		},
	);
	expect(statusRes.status).toBe(200);
	expect(
		statusRes.data.hits.some(
			(h: { value: { rid: string } }) => h.value.rid === first.rid,
		),
	).toBe(true);

	const aggRes = await call("POST", "/issues/api/search/issues/v2/search", {
		filters: [],
		aggregations: {
			totalOpenCount: {
				field: "ISSUE_ID",
				filters: [
					{ type: "status", status: { include: ["OPEN"], type: "include" } },
				],
			},
		},
		count: 0,
		from: 0,
	});
	expect(aggRes.status).toBe(200);
	expect(aggRes.data.aggregations.totalOpenCount.value).toBeGreaterThanOrEqual(
		2,
	);

	const batchRes = await call("POST", "/issues/api/search/issues/v2/batch", [
		{ filters: [], count: 0, from: 0 },
		{ filters: [{ type: "archived", archived: "ARCHIVED" }], count: 0, from: 0 },
	]);
	expect(batchRes.status).toBe(200);
	expect(Array.isArray(batchRes.data)).toBe(true);
	expect(batchRes.data.length).toBe(2);
	expect(batchRes.data[1].hits.length).toBe(0);
	const batchV2 = await call("POST", "/issues/api/search/issues/v2/batch-v2", {
		requests: [
			{ filters: [{ type: "text", text: { queries: ["search target alpha"] } }], count: 10, from: 0 },
			{ filters: [{ type: "text", text: { queries: ["no matching issue 321"] } }], count: 10, from: 0 },
		],
	});
	expect(batchV2.data.responses[0].hits.some((hit: any) => hit.value.rid === first.rid)).toBe(true);
	expect(batchV2.data.responses[1].hits).toEqual([]);
});

test("tag service creates, updates, associates and archives tags", async () => {
	await pg`select 1`;
	const issue = openIssue({ title: "tag target" });

	const createRes = await call("POST", "/issues/api/tags", {
		name: "needs-triage",
		color: "#ff0000",
		category: "status",
	});
	expect(createRes.status).toBe(200);
	const tagRid = createRes.data.tag.rid;
	expect(createRes.data.tag.name).toBe("needs-triage");

	const listRes = await call("GET", "/issues/api/tags?pageSize=300");
	expect(listRes.status).toBe(200);
	expect(listRes.data.values.some((t: { rid: string }) => t.rid === tagRid)).toBe(
		true,
	);

	const updateRes = await call("PUT", `/issues/api/tags/${tagRid}`, {
		color: "#00ff00",
	});
	expect(updateRes.status).toBe(200);
	expect(updateRes.data.tag.color).toBe("#00ff00");

	const associateRes = await call("POST", "/issues/api/batch/resource/tags", {
		addTagRids: [tagRid],
		issueRids: [issue.rid],
		removeTagRids: [],
	});
	expect(associateRes.status).toBe(200);

	const getIssue = await call("GET", `/issues/api/issues/${issue.rid}`);
	expect(getIssue.data.tagRids).toContain(tagRid);

	const assocRes = await call(
		"GET",
		`/issues/api/batch/resource/tags?resourceRid=${issue.rid}`,
	);
	expect(assocRes.status).toBe(200);
	expect(
		assocRes.data.associatedTags[0].tags.some(
			(t: { rid: string }) => t.rid === tagRid,
		),
	).toBe(true);

	const recordsRes = await call(
		"GET",
		`/issues/api/issues/${issue.rid}/tags/records`,
	);
	expect(recordsRes.status).toBe(200);
	expect(recordsRes.data.records.length).toBe(1);

	const archiveRes = await call("DELETE", `/issues/api/tags/${tagRid}`);
	expect(archiveRes.status).toBe(200);
	const afterDelete = await call("GET", "/issues/api/tags?pageSize=300");
	expect(
		afterDelete.data.values.some((t: { rid: string }) => t.rid === tagRid),
	).toBe(false);
});

test("settings service reports allowed global issue settings", async () => {
	await pg`select 1`;
	const res = await call("POST", "/issues/api/settings/access", {});
	expect(res.status).toBe(200);
	expect(res.data.allowedGlobalIssueSettings.TAG).toContain("TAG");
	expect(Array.isArray(res.data.scopeIdAndAllowedIssueSettingsSet)).toBe(true);
	const scoped = await call("POST", "/issues/api/settings/access", {
		checkGlobalSettings: false,
		scopeIds: [
			{ type: "organizationRid", organizationRid: "ri.multipass.main.organization.missing" },
		],
	});
	expect(scoped.data.allowedGlobalIssueSettings).toEqual({});
	expect(scoped.data.scopeIdAndAllowedIssueSettingsSet[0].allowedIssueSettings).toEqual({});
});

test("issues comments service creates, pages, updates and deletes comments", async () => {
	await pg`select 1`;
	const issue = openIssue({ title: "issue with comments" });

	const visibilityRes = await call(
		"GET",
		`/issues/api/comments/issues/${issue.rid}/visibility`,
	);
	expect(visibilityRes.status).toBe(200);
	expect(visibilityRes.data).toEqual(["ALL"]);
	const supportIssue = openIssue({ title: "support visibility", supportType: "HELP" });
	const supportVisibility = await call("GET", `/issues/api/comments/issues/${supportIssue.rid}/visibility`);
	expect(supportVisibility.data).toEqual(["ALL", "PALANTIR_SUPPORT"]);
	const unknownVisibility = await call("GET", "/issues/api/comments/issues/ri.issues.main.issue.missing/visibility");
	expect(unknownVisibility.status).toBe(404);

	const createRes = await call(
		"PUT",
		`/issues/api/comments/issues/${issue.rid}/comment`,
		{
			content: { text: "hello @admin", references: [] },
			commentVisibility: "ALL",
		},
	);
	expect(createRes.status).toBe(200);
	const commentId = createRes.data.comment.id;
	expect(createRes.data.comment.content.text).toBe("hello @admin");

	const eventsRes = await call(
		"GET",
		`/issues/api/comments/${issue.rid}/comments`,
	);
	expect(eventsRes.status).toBe(200);
	expect(eventsRes.data.comments.length).toBe(1);

	const pageRes = await call("POST", "/issues/api/comments/comments/page-v2", {
		issueRid: issue.rid,
		pageSize: 10,
		sortOrder: "OLDEST_TO_NEWEST",
	});
	expect(pageRes.status).toBe(200);
	expect(pageRes.data.totalCommentCount).toBe(1);
	expect(pageRes.data.comments[0].id).toBe(commentId);

	const countsRes = await call("POST", "/issues/api/comments/comments/counts", {
		resources: [{ rid: issue.rid }],
	});
	expect(countsRes.status).toBe(200);
	expect(countsRes.data.responses[issue.rid].totalCount).toBe(1);

	const batchRes = await call("POST", "/issues/api/comments/comments/batch", {
		requests: [{ issueRid: issue.rid }],
	});
	expect(batchRes.status).toBe(200);
	expect(batchRes.data.responses[0].response.comments.length).toBe(1);

	const updateRes = await call(
		"PUT",
		`/issues/api/comments/issues/${issue.rid}/comment/${commentId}`,
		{ content: { text: "edited text", references: [] } },
	);
	expect(updateRes.status).toBe(200);
	expect(updateRes.data.comment.content.text).toBe("edited text");

	const summaryRes = await call(
		"GET",
		`/issues/api/issues/${issue.rid}/full-summary`,
	);
	expect(summaryRes.status).toBe(200);
	expect(
		summaryRes.data.records.some((r: { type: string }) => r.type === "COMMENT"),
	).toBe(true);

	const deleteUrl = new URL(
		`http://localhost/comments/api/${issue.rid}/comments/${commentId}`,
	);
	const deleteRes = await comments.handle({
		path: deleteUrl.pathname,
		url: deleteUrl,
		method: "DELETE",
		req: new Request(deleteUrl, { method: "DELETE" }),
		body: async () => undefined,
	});
	expect(deleteRes?.status).toBe(204);

	const afterDelete = await call(
		"GET",
		`/issues/api/comments/${issue.rid}/comments`,
	);
	expect(afterDelete.data.comments.length).toBe(0);
});
