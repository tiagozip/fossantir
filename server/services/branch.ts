import { kvGet, kvWriter } from "../db";
import { handleBranchProtection } from "./_branch-protection";
import { branchesOf, byRid, type Resource, resources, transactions } from "../lib/store";
import { currentUser } from "../lib/current-user";
import { authorize, deniedResponse, readabilityFor, WRITE } from "../lib/access";
import { resolvePrincipal } from "../lib/authz";
import { type Ctx, json, type Service } from "../router";

const PREFIX = "/branch-service/api";
const DEFAULT = "master";
const NS = "branch-service";

type Grant = { role: string; principal: Record<string, unknown> };
type Custom = {
	rid: string;
	name: string;
	displayName: string;
	description: string;
	resourceRids: string[];
	parentBranchRid: string | null;
	state: "OPEN" | "CLOSED";
	active: boolean;
	dataCanBeDeleted: boolean;
	markings: unknown[];
	roleGrants: Grant[];
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};
type Proposal = {
	rid: string;
	branchRid: string;
	title: string;
	description: string;
	status: "OPEN" | "CLOSED" | "DEPLOYED";
	createdBy: string;
	createdAt: string;
	updatedAt: string;
	deployedAt: string | null;
};
type Deployment = {
	rid: string;
	branchRid: string;
	proposalRid: string;
	buildRid: string;
	status: "PENDING" | "SUCCEEDED" | "ABORTED";
	createdBy: string;
	startedAt: string;
	finishedAt: string | null;
	versions?: Record<string, string | null>;
};
type State = {
	branches: Custom[];
	proposals: Proposal[];
	deployments: Deployment[];
};

const saved = await kvGet<State>(NS, "state");
const customs = new Map((saved?.branches ?? []).map((b) => [b.rid, b]));
const proposals = new Map((saved?.proposals ?? []).map((p) => [p.rid, p]));
const deployments = new Map((saved?.deployments ?? []).map((d) => [d.rid, d]));
const save = kvWriter(NS, "state", () => ({
	branches: [...customs.values()],
	proposals: [...proposals.values()],
	deployments: [...deployments.values()],
}));

const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

const error = (
	status: number,
	errorCode: string,
	errorName: string,
	parameters: Record<string, unknown> = {},
) =>
	json(
		{
			errorCode,
			errorName: `BranchService:${errorName}`,
			errorInstanceId: uid(),
			parameters,
		},
		{ status },
	);
const notFound = (errorName: string, parameters: Record<string, unknown>) =>
	error(404, "NOT_FOUND", errorName, parameters);
const invalid = (message: string) =>
	error(400, "INVALID_ARGUMENT", "InvalidArgument", { message });
const forbidden = () => error(403, "PERMISSION_DENIED", "PermissionDenied");
const mayEdit = (createdBy: string) => currentUser().isAdmin || createdBy === currentUser().id;
const holds = async (custom: Pick<Custom, "createdBy" | "roleGrants">, roles?: string[]) => {
	const { id } = currentUser();
	if (custom.createdBy === id) return true;
	const { groups } = await resolvePrincipal(id);
	return custom.roleGrants.some(
		(grant) =>
			(!roles || roles.includes(grant.role.toUpperCase())) &&
			(grant.principal.id === id || groups.has(String(grant.principal.id))),
	);
};
const mayChange = async (custom: Custom) =>
	currentUser().isAdmin || (await holds(custom, ["OWNER", "EDITOR"]));
const viewer = async () => {
	const readable = await readabilityFor();
	const { groups } = await resolvePrincipal(currentUser().id);
	return (record: { createdBy: string; roleGrants: unknown[]; resourceRids: string[] }) =>
		mayEdit(record.createdBy) ||
		(record.roleGrants as Grant[]).some(({ principal }) => principal.id === currentUser().id || groups.has(String(principal.id))) ||
		record.resourceRids.some(readable);
};
const resourceWrite = async (rids: string[]) => {
	for (const rid of rids) {
		const decision = await authorize(rid, WRITE);
		if (!decision.allowed) return deniedResponse(decision);
	}
	return undefined;
};

const text = (value: unknown) =>
	typeof value === "string" ? value.trim() : "";
const strings = (value: unknown) =>
	Array.isArray(value)
		? [...new Set(value.filter((v): v is string => typeof v === "string"))]
		: undefined;

const branchRidOf = (resource: Resource, name: string) =>
	`ri.branch-service.main.branch.${resource.rid.replaceAll(".", "-")}-${name}`;

export const catalogNames = (resource: Resource) =>
	resource.type === "dataset"
		? branchesOf(resource.rid).map((branch) => branch.id)
		: [DEFAULT];

export const derivedOf = (resource: Resource, name: string) => {
	const stored = branchesOf(resource.rid).find((branch) => branch.id === name);
	const parent = stored?.parentBranchId;
	const rid = branchRidOf(resource, name);
	return {
		rid,
		name,
		displayName: name,
		description: "",
		resourceRid: resource.rid,
		resourceRids: [resource.rid],
		parentBranchRid: parent ? branchRidOf(resource, parent) : null,
		isDefault: name === DEFAULT,
		state: "OPEN",
		active: true,
		dataCanBeDeleted: false,
		markings: [],
		roleGrants: [
			{ role: "OWNER", principal: { type: "USER", id: resource.createdBy } },
		],
		createdBy: resource.createdBy,
		createdAt: stored?.createdAt ?? resource.createdAt,
		updatedAt: resource.updatedAt,
	};
};

type Record_ = ReturnType<typeof derivedOf>;

const recordOf = (custom: Custom): Record_ => ({
	rid: custom.rid,
	name: custom.name,
	displayName: custom.displayName,
	description: custom.description,
	resourceRid: custom.resourceRids[0] ?? (null as unknown as string),
	resourceRids: custom.resourceRids,
	parentBranchRid: custom.parentBranchRid,
	isDefault: false,
	state: custom.state,
	active: custom.active,
	dataCanBeDeleted: custom.dataCanBeDeleted,
	markings: custom.markings as never[],
	roleGrants: custom.roleGrants as never[],
	createdBy: custom.createdBy,
	createdAt: custom.createdAt,
	updatedAt: custom.updatedAt,
});

const findDerived = (branchRid: string) => {
	for (const resource of resources) {
		const name = catalogNames(resource).find(
			(name) => branchRidOf(resource, name) === branchRid,
		);
		if (name) return derivedOf(resource, name);
	}
	return undefined;
};

const findRecord = (branchRid: string) => {
	const custom = customs.get(branchRid);
	return custom ? recordOf(custom) : findDerived(branchRid);
};

const resourceView = (rid: string) => {
	const resource = byRid(rid);
	return {
		resourceRid: rid,
		name: resource?.name ?? null,
		resourceType: resource?.type ?? null,
		version: resource?.updatedAt ?? null,
	};
};

const missingBranch = (branchRid: string) =>
	notFound("BranchNotFound", { branchRid });

const ancestry = (branchRid: string) => {
	const nodes: Record_[] = [];
	const seen = new Set<string>();
	let cursor: string | null = branchRid;
	while (cursor && !seen.has(cursor)) {
		const record = findRecord(cursor);
		if (!record) break;
		nodes.push(record);
		seen.add(cursor);
		cursor = record.parentBranchRid;
	}
	return nodes;
};

const paged = <T>(items: T[], body: Record<string, unknown>) => {
	const size = Math.min(Math.max(Number(body.pageSize) || 100, 1), 1000);
	const start = Math.max(
		Number.parseInt(String(body.pageToken ?? "0"), 10) || 0,
		0,
	);
	const end = start + size;
	return {
		values: items.slice(start, end),
		nextPageToken: end < items.length ? String(end) : null,
	};
};

const validateResourceRids = (rids: string[] | undefined) => {
	if (!rids) return invalid("resourceRids must be an array of strings");
	const missing = rids.find((rid) => !byRid(rid));
	if (missing) return notFound("ResourceNotFound", { resourceRid: missing });
	return undefined;
};

const customOnly = (branchRid: string) => {
	const custom = customs.get(branchRid);
	if (custom) return { custom };
	return {
		response: findDerived(branchRid)
			? error(409, "CONFLICT", "DefaultBranchImmutable", { branchRid })
			: missingBranch(branchRid),
	};
};

const touch = async (custom: Custom) => {
	custom.updatedAt = now();
	await save();
	return json({ branchRecord: recordOf(custom) });
};

const nameClash = (name: string, except?: string) =>
	[...customs.values()].some((b) => b.name === name && b.rid !== except);

const create = async (body: Record<string, any>) => {
	const name = text(body.name) || text(body.displayName);
	if (!name || name.length > 256 || name.includes("/"))
		return invalid("a branch needs a name without slashes");
	if (name === DEFAULT || nameClash(name))
		return error(409, "CONFLICT", "BranchAlreadyExists", { name });
	const rids =
		strings(
			body.resourceRids ??
				body.resources?.map?.((r: any) => r?.resourceRid ?? r),
		) ?? [];
	const bad = validateResourceRids(rids);
	if (bad) return bad;
	const denied = await resourceWrite(rids);
	if (denied) return denied;
	const parent = body.parentBranchRid ? String(body.parentBranchRid) : null;
	if (parent && !findRecord(parent)) return missingBranch(parent);
	if (parent && !mayEdit(findRecord(parent)!.createdBy)) return forbidden();
	const ts = now();
	const custom: Custom = {
		rid: `ri.branch-service.main.branch.${uid()}`,
		name,
		displayName: text(body.displayName) || name,
		description: text(body.description),
		resourceRids: rids,
		parentBranchRid: parent,
		state: "OPEN",
		active: true,
		dataCanBeDeleted: false,
		markings: [],
		roleGrants: [{ role: "OWNER", principal: { type: "USER", id: currentUser().id } }],
		createdBy: currentUser().id,
		createdAt: ts,
		updatedAt: ts,
	};
	customs.set(custom.rid, custom);
	await save();
	return json({ branchRecord: recordOf(custom) });
};

export const changeBranchResources = async (body: Record<string, any>, add: boolean) => {
	const branchRid = text(body.branchRid);
	const target = customOnly(branchRid);
	if (!target.custom) return target.response;
	if (!(await mayChange(target.custom))) return forbidden();
	const rids = strings(body.resourceRids);
	const bad = validateResourceRids(rids);
	if (bad) return bad;
	const denied = await resourceWrite(rids ?? []);
	if (denied) return denied;
	const current = new Set(target.custom.resourceRids);
	for (const rid of rids ?? []) {
		if (add) current.add(rid);
		else current.delete(rid);
	}
	target.custom.resourceRids = [...current];
	return touch(target.custom);
};

const proposalView = (proposal: Proposal) => ({ proposal });

const deployable = (branchRid: string, proposalRid: string) => {
	const reasons: string[] = [];
	const proposal = proposals.get(proposalRid);
	const custom = customs.get(branchRid);
	if (!custom) reasons.push("branch is not a deployable branch");
	if (!proposal) reasons.push("proposal does not exist");
	else if (proposal.branchRid !== branchRid)
		reasons.push("proposal belongs to another branch");
	else if (proposal.status !== "OPEN")
		reasons.push(`proposal is ${proposal.status.toLowerCase()}`);
	if (custom && custom.state !== "OPEN") reasons.push("branch is closed");
	return { deployable: reasons.length === 0, reasons, errors: reasons };
};

const versionsOf = (record: Record_) => Object.fromEntries(
	record.resourceRids.map((rid) => {
		const branchName = branchesOf(rid).some((branch) => branch.id === record.name) ? record.name : DEFAULT;
		const head = transactions.findLast((txn) => txn.datasetRid === rid && txn.branchId === branchName && txn.status === "COMMITTED");
		return [rid, head?.rid ?? resourceView(rid).version];
	}),
);

const deploy = async (branchRid: string, proposalRid: string, defer = false) => {
	const check = deployable(branchRid, proposalRid);
	const proposal = proposals.get(proposalRid);
	const custom = customs.get(branchRid);
	if (!check.deployable || !proposal || !custom)
		return error(409, "CONFLICT", "ProposalNotDeployable", {
			branchRid,
			proposalRid,
			reasons: check.reasons,
		});
	if (!(await mayChange(custom))) return forbidden();
	const denied = await resourceWrite(custom.resourceRids);
	if (denied) return denied;
	const pending = [...deployments.values()].find((d) => d.branchRid === branchRid && d.status === "PENDING");
	if (pending && pending.proposalRid !== proposalRid)
		return error(409, "CONFLICT", "ProposalNotDeployable", { branchRid, proposalRid, reasons: ["branch already has a pending deployment"] });
	if (pending && defer) return json({ deploymentRid: pending.rid, deploymentRecord: pending });
	const ts = now();
	const deployment: Deployment = pending ?? {
		rid: `ri.branch-service.main.deployment.${uid()}`,
		branchRid,
		proposalRid,
		buildRid: `ri.foundry.main.build.${uid()}`,
		status: defer ? "PENDING" : "SUCCEEDED",
		createdBy: currentUser().id,
		startedAt: ts,
		finishedAt: defer ? null : ts,
	};
	deployments.set(deployment.rid, deployment);
	if (!defer) {
		deployment.status = "SUCCEEDED";
		deployment.finishedAt = ts;
		deployment.versions = versionsOf(recordOf(custom));
		proposal.status = "DEPLOYED";
		proposal.deployedAt = ts;
		proposal.updatedAt = ts;
		custom.state = "CLOSED";
		custom.updatedAt = ts;
	}
	await save();
	return json({
		deploymentRid: deployment.rid,
		deploymentRecord: deployment,
	});
};

type Args = { m: string[]; body: Record<string, any>; ctx: Ctx };
type Route = [string, string, (args: Args) => Promise<Response> | Response];

const withBranch =
	(fn: (record: Record_, args: Args) => Response | Promise<Response>) =>
	async (args: Args) => {
		const branchRid = decodeURIComponent(args.m[1]);
		const record = findRecord(branchRid);
		return record && (await viewer())(record) ? fn(record, args) : missingBranch(branchRid);
	};

const withCustom =
	(fn: (custom: Custom, args: Args) => Response | Promise<Response>) =>
	async (args: Args) => {
		const target = customOnly(decodeURIComponent(args.m[1]));
		return target.custom ? (await mayChange(target.custom)) ? fn(target.custom, args) : forbidden() : target.response;
	};

const withProposal =
	(fn: (proposal: Proposal, args: Args) => Response | Promise<Response>) =>
	(args: Args) => {
		const rid = decodeURIComponent(args.m[1]);
		const proposal = proposals.get(rid);
		return proposal
			? mayEdit(proposal.createdBy) ? fn(proposal, args) : forbidden()
			: notFound("ProposalNotFound", { proposalRid: rid });
	};

const updateProposal = withProposal(async (proposal, { body }) => {
	if (proposal.status !== "OPEN")
		return error(409, "CONFLICT", "ProposalNotOpen", {
			proposalRid: proposal.rid,
		});
	const title = text(body.title ?? body.name);
	if (title) proposal.title = title;
	if (typeof body.description === "string")
		proposal.description = body.description;
	proposal.updatedAt = now();
	await save();
	return json(proposalView(proposal));
});

const createProposal = async ({ body }: Args) => {
	const branchRid = text(body.branchRid);
	const custom = customs.get(branchRid);
	if (!custom) {
		return findDerived(branchRid)
			? invalid("the default branch cannot have a proposal")
			: missingBranch(branchRid);
	}
	if (!(await mayChange(custom))) return forbidden();
	const title = text(body.title ?? body.name) || custom.displayName;
	const ts = now();
	const proposal: Proposal = {
		rid: `ri.branch-service.main.proposal.${uid()}`,
		branchRid,
		title,
		description: text(body.description),
		status: "OPEN",
		createdBy: currentUser().id,
		createdAt: ts,
		updatedAt: ts,
		deployedAt: null,
	};
	proposals.set(proposal.rid, proposal);
	await save();
	return json(proposalView(proposal));
};

const stateChange = (fn: (custom: Custom) => void) =>
	withCustom(async (custom) => {
		fn(custom);
		return touch(custom);
	});

const routes: Route[] = [
	["POST", "/branch/create", ({ body }) => create(body)],
	["POST", "/branch/create-v2", ({ body }) => create(body)],
	["PUT", "/branch/add-resources", ({ body }) => changeBranchResources(body, true)],
	[
		"PUT",
		"/branch/remove-resources",
		({ body }) => changeBranchResources(body, false),
	],
	[
		"PUT",
		"/branch/load/{}",
		withBranch((record) => json({ branchRecord: record })),
	],
	[
		"PUT",
		"/branch/batch-get-branches",
		async ({ body }) => {
			const rids = strings(body.branchRids ?? body.rids);
			if (!rids) return invalid("branchRids must be an array of strings");
			const visible = await viewer();
			const records: Record<string, Record_> = {};
			for (const rid of rids) {
				const record = findRecord(rid);
				if (record && visible(record)) records[rid] = record;
			}
			return json({ branchRecords: records });
		},
	],
	[
		"PUT",
		"/branch/update/{}",
		withCustom((custom, { body }) => {
			const displayName = text(body.displayName);
			if (displayName) custom.displayName = displayName;
			if (typeof body.description === "string")
				custom.description = body.description;
			return touch(custom);
		}),
	],
	[
		"PUT",
		"/branch/rename/{}",
		withCustom((custom, { body }) => {
			const name = text(body.name) || text(body.displayName);
			if (!name || name.includes("/"))
				return invalid("a branch needs a name without slashes");
			if (name === DEFAULT || nameClash(name, custom.rid))
				return error(409, "CONFLICT", "BranchAlreadyExists", { name });
			custom.name = name;
			custom.displayName = text(body.displayName) || name;
			return touch(custom);
		}),
	],
	[
		"PUT",
		"/branch/close/{}",
		stateChange((c) => {
			c.state = "CLOSED";
		}),
	],
	[
		"PUT",
		"/branch/open/{}",
		stateChange((c) => {
			c.state = "OPEN";
		}),
	],
	[
		"PUT",
		"/branch/mark-active/{}",
		stateChange((c) => {
			c.active = true;
		}),
	],
	[
		"PUT",
		"/branch/mark-inactive/{}",
		stateChange((c) => {
			c.active = false;
		}),
	],
	[
		"PUT",
		"/branch/mark-data-can-be-deleted/{}",
		stateChange((c) => {
			c.dataCanBeDeleted = true;
		}),
	],
	["POST", "/branch/proposal/create", createProposal],
	["POST", "/branch/proposal/create-v2", createProposal],
	["PUT", "/branch/proposal/update/{}", updateProposal],
	["PUT", "/branch/proposal/update-v2/{}", updateProposal],
	[
		"PUT",
		"/branch/proposal/load/{}",
		async ({ m }) => {
			const proposalRid = decodeURIComponent(m[1]);
			const proposal = proposals.get(proposalRid);
			const record = proposal && findRecord(proposal.branchRid);
			return proposal && record && (await viewer())(record) ? json(proposalView(proposal)) : notFound("ProposalNotFound", { proposalRid });
		},
	],
	[
		"PUT",
		"/branch/proposal/batch-get",
		async ({ body }) => {
			const rids = strings(body.proposalRids ?? body.rids);
			if (!rids) return invalid("proposalRids must be an array of strings");
			const visible = await viewer();
			return json({
				proposals: Object.fromEntries(
					rids.flatMap((rid) => {
						const proposal = proposals.get(rid);
						const record = proposal && findRecord(proposal.branchRid);
						return record && visible(record) ? [[rid, proposal]] : [];
					}),
				),
			});
		},
	],
	[
		"PUT",
		"/branch/proposal/close/{}",
		withProposal(async (proposal) => {
			if (proposal.status === "DEPLOYED")
				return error(409, "CONFLICT", "ProposalAlreadyDeployed", {
					proposalRid: proposal.rid,
				});
			proposal.status = "CLOSED";
			proposal.updatedAt = now();
			await save();
			return json(proposalView(proposal));
		}),
	],
	[
		"PUT",
		"/branch/branch-resources/{}",
		withBranch(async (record, { body }) => {
			const readable = record.resourceRids.filter(await readabilityFor());
			const page = paged(readable, { pageSize: 1000, ...body });
			return json({
				branchedResources: page.values,
				nextPageToken: page.nextPageToken,
			});
		}),
	],
	[
		"PUT",
		"/branch/branch-resources-v2/{}",
		withBranch(async (record, { body }) => {
			const readable = record.resourceRids.filter(await readabilityFor());
			const page = paged(readable.map(resourceView), { pageSize: 1000, ...body });
			return json({
				resources: page.values,
				nextPageToken: page.nextPageToken,
			});
		}),
	],
	[
		"PUT",
		"/branch/branch-versions/{}",
		withBranch((record) =>
			json({
				versions: versionsOf(record),
			}),
		),
	],
	[
		"PUT",
		"/branch/dependency-graph/{}",
		withBranch((branch) => {
			const nodes = ancestry(branch.rid);
			const seen = new Set(nodes.map((node) => node.rid));
			return json({
				rootBranchRid: branch.rid,
				nodes: nodes.map(({ rid, name, resourceRid, parentBranchRid }) => ({
					rid,
					name,
					resourceRid,
					parentBranchRid,
				})),
				edges: nodes.flatMap((node) =>
					node.parentBranchRid && seen.has(node.parentBranchRid)
						? [{ from: node.parentBranchRid, to: node.rid }]
						: [],
				),
			});
		}),
	],
	[
		"PUT",
		"/branch/compute-deployment-parameters/{}",
		withBranch((record) =>
			json({
				branchRid: record.rid,
				resourceRids: record.resourceRids,
				parameters: {
					targetBranchName: record.parentBranchRid ? findRecord(record.parentBranchRid)?.name ?? DEFAULT : DEFAULT,
					versions: versionsOf(record),
				},
			}),
		),
	],
	[
		"PUT",
		"/branch/check-deployable/branch/{}/proposal/{}",
		({ m }) =>
			json(deployable(decodeURIComponent(m[1]), decodeURIComponent(m[2]))),
	],
	[
		"PUT",
		"/branch/check-deployable-v2/branch/{}/proposal/{}",
		({ m }) =>
			json(deployable(decodeURIComponent(m[1]), decodeURIComponent(m[2]))),
	],
	[
		"PUT",
		"/branch/check-deployable-v3/branch/{}/proposal/{}",
		({ m }) => {
			const check = deployable(
				decodeURIComponent(m[1]),
				decodeURIComponent(m[2]),
			);
			return json({ ...check, blockers: check.reasons, warnings: [] });
		},
	],
	[
		"PUT",
		"/branch/check-previewable/branch/{}",
		withBranch((record) =>
			json({
				previewable: record.state === "OPEN",
				reasons: record.state === "OPEN" ? [] : ["branch is closed"],
			}),
		),
	],
	[
		"POST",
		"/branch/deploy-proposal/branch/{}/proposal/{}",
		({ m, body }) => deploy(decodeURIComponent(m[1]), decodeURIComponent(m[2]), body.defer === true),
	],
	[
		"POST",
		"/branch/deploy-proposal-v2/branch/{}/proposal/{}",
		({ m, body }) => deploy(decodeURIComponent(m[1]), decodeURIComponent(m[2]), body.defer === true),
	],
	[
		"GET",
		"/branch/deployment-build/{}",
		({ m }) =>
			json(
				[...deployments.values()].some(
					(d) => d.buildRid === decodeURIComponent(m[1]),
				),
			),
	],
	[
		"PUT",
		"/branch/deployment-record",
		async ({ body }) => {
			const rid = text(body.deploymentRid);
			const record = deployments.get(rid);
			const branch = record && findRecord(record.branchRid);
			return branch && (await viewer())(branch)
				? json({ deploymentRecord: record })
				: notFound("DeploymentNotFound", { deploymentRid: rid });
		},
	],
	[
		"PUT",
		"/branch/deployment-history",
		async ({ body }) => {
			const visible = await viewer();
			const items = [...deployments.values()]
				.filter(
					(d) =>
						visible(findRecord(d.branchRid) ?? { createdBy: d.createdBy, roleGrants: [], resourceRids: [] }) &&
						(!body.branchRid || d.branchRid === body.branchRid) &&
						(!body.proposalRid || d.proposalRid === body.proposalRid),
				)
				.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
			const page = paged(items, body);
			return json({
				deployments: page.values,
				nextPageToken: page.nextPageToken,
			});
		},
	],
	[
		"PUT",
		"/branch/abort-deployment",
		async ({ body }) => {
			const rid = text(body.deploymentRid);
			const record = deployments.get(rid);
			if (!record)
				return notFound("DeploymentNotFound", { deploymentRid: rid });
			const custom = customs.get(record.branchRid);
			if (!(custom ? await mayChange(custom) : currentUser().isAdmin)) return forbidden();
			if (record.status !== "PENDING")
				return error(409, "CONFLICT", "DeploymentNotInProgress", {
					deploymentRid: rid,
					status: record.status,
				});
			record.status = "ABORTED";
			record.finishedAt = now();
			await save();
			return json({ deploymentRecord: record });
		},
	],
	[
		"PUT",
		"/branch/validate-resource",
		({ body }) => {
			const rid = text(body.resourceRid);
			return byRid(rid)
				? json({ valid: true, errors: [] })
				: json({ valid: false, errors: [`resource ${rid} does not exist`] });
		},
	],
	[
		"PUT",
		"/branch/validate-create-branch-with-resources",
		({ body }) => {
			const errors: string[] = [];
			const name = text(body.name) || text(body.displayName);
			if (!name || name.includes("/"))
				errors.push("a branch needs a name without slashes");
			else if (name === DEFAULT || nameClash(name))
				errors.push(`branch ${name} already exists`);
			const rids = strings(body.resourceRids) ?? [];
			for (const rid of rids)
				if (!byRid(rid)) errors.push(`resource ${rid} does not exist`);
			return json({ valid: errors.length === 0, errors });
		},
	],
	[
		"PUT",
		"/branch/validate-add-resources-to-branch",
		({ body }) => {
			const errors: string[] = [];
			const branchRid = text(body.branchRid);
			if (!customs.has(branchRid))
				errors.push(`branch ${branchRid} cannot take resources`);
			for (const rid of strings(body.resourceRids) ?? [])
				if (!byRid(rid)) errors.push(`resource ${rid} does not exist`);
			return json({ valid: errors.length === 0, errors });
		},
	],
	[
		"PUT",
		"/branch/validate-can-remove-resources-from-branch",
		({ body }) => {
			const errors: string[] = [];
			const custom = customs.get(text(body.branchRid));
			if (!custom)
				errors.push(`branch ${text(body.branchRid)} cannot lose resources`);
			for (const rid of strings(body.resourceRids) ?? [])
				if (custom && !custom.resourceRids.includes(rid))
					errors.push(`resource ${rid} is not on the branch`);
			return json({ valid: errors.length === 0, errors });
		},
	],
	[
		"GET",
		"/branch/backend-information",
		() =>
			json({
				defaultBranchName: DEFAULT,
				branchCount: customs.size,
				openBranchCount: [...customs.values()].filter((b) => b.state === "OPEN").length,
				pendingDeployments: [...deployments.values()].filter((d) => d.status === "PENDING").length,
				supportedResourceTypes: [
					...new Set(resources.map((r) => r.type)),
				].sort(),
			}),
	],
	[
		"GET",
		"/branch/branch-from-dataset-branch-id/{}",
		async ({ m }) => {
			const name = decodeURIComponent(m[1]);
			const visible = await viewer();
			const custom = [...customs.values()].find((b) => b.name === name && visible(b));
			return json(custom ? { branchRid: custom.rid } : {});
		},
	],
	[
		"GET",
		"/branch/branch-from-dataset-branch-id-for-user/{}",
		async ({ m }) => {
			const name = decodeURIComponent(m[1]);
			for (const custom of customs.values())
				if (custom.name === name && (await holds(custom))) return json({ branchRid: custom.rid });
			return json({});
		},
	],
	[
		"PUT",
		"/branch/branch-parent-rids",
		async ({ body }) => {
			const visible = await viewer();
			return json({
				branchParentRids: Object.fromEntries(
					(strings(body.branchRids) ?? []).flatMap((rid) => {
						const record = findRecord(rid);
						return record && visible(record) ? [[rid, record.parentBranchRid]] : [];
					}),
				),
			});
		},
	],
	[
		"PUT",
		"/branch/markings/{}",
		withCustom(async (custom, { body }) => {
			if (!Array.isArray(body.markings))
				return invalid("markings must be an array");
			custom.markings = body.markings;
			await touch(custom);
			return json({ markings: custom.markings });
		}),
	],
	[
		"GET",
		"/branch/markings/{}",
		withBranch((record) => json({ markings: record.markings })),
	],
	[
		"PUT",
		"/branch/roles/{}",
		withCustom(async (custom, { body }) => {
			const grants = body.roleGrants;
			if (
				!Array.isArray(grants) ||
				!grants.every(
					(g) =>
						typeof g?.role === "string" &&
						g.principal &&
						typeof g.principal === "object",
				)
			)
				return invalid(
					"roleGrants must be an array of role and principal pairs",
				);
			custom.roleGrants = grants;
			await touch(custom);
			return json({ roleGrants: custom.roleGrants });
		}),
	],
	[
		"GET",
		"/branch/roles/{}",
		withBranch((record) => json({ roleGrants: record.roleGrants })),
	],
	[
		"PUT",
		"/branch/dropdown-search",
		async ({ body }) => {
			const visible = await viewer();
			const query = text(
				body.query ?? body.searchTerm ?? body.text,
			).toLowerCase();
			const resourceRid = text(body.resourceRid);
			const items: Record_[] = [...customs.values()]
				.filter(
					(b) =>
						visible(b) &&
						(b.name.toLowerCase().includes(query) ||
							b.displayName.toLowerCase().includes(query)),
				)
				.map(recordOf);
			const resource = resourceRid ? byRid(resourceRid) : undefined;
			if (resource)
				for (const name of catalogNames(resource))
					if (name.toLowerCase().includes(query))
						items.unshift(derivedOf(resource, name));
			const page = paged(items, body);
			return json({ branches: page.values, nextPageToken: page.nextPageToken });
		},
	],
];

const compiled = routes.map(([method, pattern, handler]) => ({
	method,
	regex: new RegExp(`^${pattern.replaceAll("{}", "([^/]+)")}$`),
	handler,
}));

const listByName = async (resourceRid: string, payload: any) => {
	const resource = byRid(resourceRid);
	if (!resource) return notFound("ResourceNotFound", { resourceRid });
	const requested: string[] = Array.isArray(payload)
		? payload
		: (payload?.branchNames ?? []);
	const derived = catalogNames(resource);
	const extra = [...customs.values()].filter((b) =>
		b.resourceRids.includes(resourceRid),
	);
	const all = [...new Set([...derived, ...extra.map((b) => b.name)])];
	const names = requested.length ? requested : all;
	return json({
		branchesByName: Object.fromEntries(
			names.map((name) => [
				name,
				[
					...(derived.includes(name) ? [derivedOf(resource, name)] : []),
					...extra.filter((b) => b.name === name).map(recordOf),
				].map((branch) => ({ branch })),
			]),
		),
	});
};

const svc: Service = {
	name: "branchApi",
	prefix: PREFIX,
	handle: async (ctx) => {
		if (ctx.path.startsWith(`${PREFIX}/branch/protection/`))
			return handleBranchProtection({ ...ctx, path: ctx.path.slice(PREFIX.length) });
		const rest = ctx.path.slice(PREFIX.length);
		if (ctx.method === "POST" && rest === "/resources/batch/branches-by-name") {
			const body = await ctx.body();
			const rids = strings(body?.rids);
			const names = strings(body?.names);
			if (!rids || !names) return invalid("rids and names must be arrays of strings");
			const branchesByName = [];
			for (const rid of rids) {
				const result = await listByName(rid, names);
				if (!result.ok) return result;
				branchesByName.push({ rid, ...(await result.json() as object) });
			}
			return json({ branchesByName });
		}
		const list = rest.match(/^\/resources\/([^/]+)\/branches-by-name$/);
		if (ctx.method === "POST" && list)
			return listByName(decodeURIComponent(list[1]), await ctx.body());
		for (const route of compiled) {
			if (route.method !== ctx.method) continue;
			const m = route.regex.exec(rest);
			if (!m) continue;
			const raw = ctx.method === "GET" ? {} : await ctx.body();
			const body =
				raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
			return route.handler({ m, body, ctx });
		}
		return undefined;
	},
};

export default svc;
