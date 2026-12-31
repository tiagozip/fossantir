import { governedRid, readabilityFor } from "../lib/access";
import { me, org, resources } from "../lib/store";
import {
	findIssue,
	type Issue,
	issueReader,
	openIssue,
	openIssuesLinkedTo,
	recordsOf,
} from "./issues";

type Ctx = {
	user: () => Record<string, unknown>;
	organization: () => Record<string, unknown>;
	principal: (id: string) => unknown;
	metadata: (rid: string) => unknown;
	cid: (value: string) => string;
};

const severityOut: Record<Issue["severity"], string> = {
	LOW: "LOW_PRIORITY",
	MEDIUM: "MEDIUM_PRIORITY",
	HIGH: "HIGH_PRIORITY",
	CRITICAL: "HIGH_PRIORITY",
	LOW_PRIORITY: "LOW_PRIORITY",
	MEDIUM_PRIORITY: "MEDIUM_PRIORITY",
	HIGH_PRIORITY: "HIGH_PRIORITY",
	BLOCKING: "BLOCKING",
};

const severityIn: Record<string, Issue["severity"]> = {
	LOW_PRIORITY: "LOW_PRIORITY",
	MEDIUM_PRIORITY: "MEDIUM_PRIORITY",
	HIGH_PRIORITY: "HIGH_PRIORITY",
	BLOCKING: "BLOCKING",
};

const statusOut: Record<Issue["status"], string> = {
	OPEN: "OPEN",
	IN_PROGRESS: "ACKNOWLEDGED",
	RESOLVED: "CLOSED",
	CLOSED: "CLOSED",
	SUPPORT_ACTION_REQUIRED: "SUPPORT_ACTION_REQUIRED",
	CUSTOMER_ACTION_REQUIRED: "CUSTOMER_ACTION_REQUIRED",
	AWAITING_FIX: "AWAITING_FIX",
	ON_ROADMAP: "ON_ROADMAP",
	PENDING_CLOSURE: "PENDING_CLOSURE",
	ACKNOWLEDGED: "ACKNOWLEDGED",
	AWAITING_VERIFY: "AWAITING_VERIFY",
	AWAITING_TRIAGE: "AWAITING_TRIAGE",
};

export const defaultSupportTypeRid = "ri.issues.main.support-type.general";

const supportType = (ctx: Ctx) => ({
	__typename: "IssueSupportType",
	rid: defaultSupportTypeRid,
	name: "General",
	description: "Report a problem or ask for help with a resource",
	disabled: false,
	centrallyManaged: false,
	issueDescriptionTemplate: "",
	hasInitialAssignee: false,
	initialAssignee: null,
	allowedAssignees: [],
	requireAssociatedResource: false,
	issueVisibility: "CONTRIBUTORS",
	applyRequiresEnrollmentPermissions: false,
	permissions: { __typename: "IssueSupportTypePermissions", canApply: true },
	relatedResourcesV2: [],
	organizations: [],
	issueSeverityDescriptions: ["HIGH_PRIORITY", "MEDIUM_PRIORITY", "LOW_PRIORITY"]
		.map((severity) => ({
			__typename: "IssueSeverityDescription",
			severity,
			description: severity.replace("_PRIORITY", "").toLowerCase(),
			_id: ctx.cid(`IssueSeverityDescription:${severity}`),
		})),
	_id: ctx.cid(`IssueSupportType:${defaultSupportTypeRid}`),
});

export const issueEnrollment = (ctx: Ctx) => ({
	supportTeams: [],
	issuesQuotas: {
		__typename: "IssuesQuotas",
		enableGlobalLabels: false,
		enableDeveloperCommunityCallout: false,
	},
	permissions: {
		__typename: "EnrollmentPermissions",
		canApplyAdministrativeSupportTypes: true,
		_id: ctx.cid(`EnrollmentPermissions:${org.rid}`),
	},
});

export const issueSupportTypes = (ctx: Ctx) => [supportType(ctx)];

const issueView = (issue: Issue, ctx: Ctx) => {
	const linked = issue.linkedResourceRid
		? ctx.metadata(issue.linkedResourceRid)
		: null;
	const assignees = issue.assigneeIds.map(
		(id) => ctx.principal(id) ?? { __typename: "User", id, username: "" },
	);
	const actor = (time: string, userId: string) => ({
		time,
		user:
			userId === me.id
				? ctx.user()
				: { __typename: "User", id: userId, username: "" },
	});
	return {
		__typename: "Issue",
		rid: issue.rid,
		title: issue.title,
		description: issue.description,
		status: statusOut[issue.status],
		severity: severityOut[issue.severity],
		assignees,
		hasAssociatedResource: linked != null,
		linkedResource: linked,
		associatedResource: linked,
		associatedOrganizations: issue.associatedOrganizationRids.map((rid) =>
			rid === org.rid
				? ctx.organization()
				: { __typename: "Organization", rid },
		),
		classification: null,
		inheritsMandatoryControlsFromAssociatedResource: false,
		hasSupportType: true,
		supportType: supportType(ctx),
		palantirSupportConfiguration: null,
		created: actor(issue.created.time, issue.created.user),
		updated: actor(issue.updated.time, issue.updated.user),
		permissionsForUser: {
			__typename: "IssuePermissions",
			canEditIssue: true,
			canEditStatus: true,
			canEditTags: true,
			canEditAssociatedOrganizations: true,
			canArchiveIssue: true,
			canWriteComments: true,
		},
		events: {
			__typename: "IssueEventsPage",
			values: recordsOf(issue.rid)
				.filter((record) => record.type === "COMMENT")
				.map((record) => ({
					__typename: "IssueEvent_Comment",
					_id: ctx.cid(`IssueEvent:${issue.rid}:${record.recordId}`),
					comment: {
						__typename: "IssueComment",
						id: `${record.recordId}`,
						message: String(record.data.message ?? ""),
						created: actor(record.time, record.user),
						modified: actor(record.time, record.user),
						_id: ctx.cid(`IssueComment:${issue.rid}:${record.recordId}`),
					},
				})),
			nextPageToken: null,
		},
		_id: ctx.cid(`Issue:${issue.rid}`),
	};
};

export const openIssuesPage = async (
	resourceRid: string,
	args: Record<string, unknown>,
	ctx: Ctx,
) => {
	const readable = await issueReader();
	const open = openIssuesLinkedTo(resourceRid).filter(readable);
	const offset = Math.max(0, Number(args.pageToken) || 0);
	const size = Math.max(0, Number(args.pageSize) || 0);
	const page = open.slice(offset, offset + size);
	return {
		__typename: "OpenIssues",
		values: page.map((issue) => issueView(issue, ctx)),
		totalNumberOfResults: open.length,
		nextPageToken:
			offset + size < open.length && size > 0 ? `${offset + size}` : null,
	};
};

const strings = (value: unknown) =>
	Array.isArray(value)
		? value.filter((item): item is string => typeof item === "string")
		: [];

export const issuesResolvers = (ctx: Ctx) => ({
	issue: async (args: Record<string, unknown>) => {
		const issue = findIssue(String(args.rid));
		if (!issue || !(await issueReader())(issue)) return null;
		return issueView(issue, ctx);
	},
	issuesQuotas: () => ({
		__typename: "IssuesQuotas",
		enableGlobalLabels: false,
		enableDeveloperCommunityCallout: false,
	}),
	createIssue: async (args: Record<string, unknown>) => {
		const linked =
			typeof args.linkedResourceRid === "string"
				? args.linkedResourceRid
				: null;
		if (linked && !resources.some((item) => item.rid === linked)) return null;
		if (linked && governedRid(linked) && !(await readabilityFor())(linked))
			return null;
		const issue = openIssue({
			title: String(args.title ?? ""),
			description: String(args.description ?? ""),
			severity: severityIn[String(args.severity)] ?? "MEDIUM_PRIORITY",
			assigneeIds: strings(args.assigneeIds),
			linkedResourceRid: linked,
			tagRids: strings(args.tagRids),
			cbacMarkings: strings(args.cbacMarkings),
			associatedOrganizationRids: strings(args.associatedOrganizationRids),
		});
		return issueView(issue, ctx);
	},
});
