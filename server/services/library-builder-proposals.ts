import { kvGet, kvSet, migrate, pg, transaction } from "../db";
import { READ, WRITE } from "../lib/access";
import { currentUser } from "../lib/current-user";
import { resolvePrincipal } from "../lib/authz";
import { json, type Service } from "../router";
import { headContributors, libraryPermits, loadLibrary, lockLibrary, mergeConflicts, mergeSandboxes } from "./library-builder";

type Obj = Record<string, any>;
type Proposal = { rid: string; id: string; libraryRid: string; details: Obj; version: number; status: { type: string; closed?: Obj; merged?: Obj }; createdAt: string; reviews: Record<string, Obj>; events: Obj[] };
const prefix = "/ai-fde/api/library-builder";
const namespace = "library-builder-proposals";
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
const conflict = (errorName = "Default:Conflict", parameters?: Obj) => json({ errorCode: "CONFLICT", errorName, ...(parameters ? { parameters } : {}) }, 409);
const load = async (rid: string) => (await kvGet<Record<string, Proposal>>(namespace, rid)) ?? {};
const indexed = async (rid: string) => {
	const index = await kvGet<{ libraryRid: string; id: string }>("library-builder-proposal-index", rid);
	if (!index || !(await libraryPermits(index.libraryRid, READ))) return undefined;
	return (await load(index.libraryRid))[index.id];
};
const publicProposal = ({ events, ...proposal }: Proposal) => proposal;
const event = (proposal: Proposal, type: string, value: Obj) => proposal.events.push({ id: crypto.randomUUID(), type, value, userId: currentUser().id, timestamp: new Date().toISOString() });

type Library = NonNullable<Awaited<ReturnType<typeof loadLibrary>>>;
const sidesOf = (library: Library, { details }: Proposal) => {
	const isProtected = (id: string) => Boolean(library.settings.protectedSandboxes?.includes(id));
	const [baseId, headId] = isProtected(details.targetSandbox) && !isProtected(details.sourceSandbox)
		? [details.targetSandbox, details.sourceSandbox]
		: [details.sourceSandbox, details.targetSandbox];
	return { base: library.sandboxes[baseId], head: library.sandboxes[headId], isProtected: isProtected(baseId) };
};
const approvalOf = async (library: Library, proposal: Proposal) => {
	const { base, head } = sidesOf(library, proposal);
	const reviews = Object.entries(proposal.reviews);
	const approvers = reviews.filter(([, review]) => review.decision === "APPROVE" && review.headVersionId === head.version).map(([user]) => user);
	if (reviews.some(([, review]) => review.decision === "REQUEST_CHANGES")) return false;
	const saved = await kvGet<{ policy: Obj }>("library-builder-approval-policy", proposal.libraryRid);
	const policy = saved?.policy ?? { type: "editors", editors: { contributorsCanApprove: true } };
	if (policy.type === "none") return true;
	const contributors = headContributors(library, base, head).add(proposal.events[0]?.userId);
	const eligible = (rule: Obj) => (rule.contributorsCanApprove ? approvers : approvers.filter((user) => !contributors.has(user)));
	if (policy.type === "editors") return eligible(policy.editors ?? {}).length > 0;
	const kind = policy.type === "custom" ? policy.custom?.type : undefined;
	if (kind !== "all" && kind !== "any") return false;
	const rule: Obj = policy.custom[kind] ?? {};
	const principals = await Promise.all(eligible(rule).map(async (user) => [user, (await resolvePrincipal(user)).groups] as const));
	const satisfied = (rule.approvals ?? []).map(({ user, group }: Obj) => principals.some(([id, groups]) => id === user?.user || groups.has(group?.groupId)));
	return satisfied.length > 0 && (kind === "all" ? satisfied.every(Boolean) : satisfied.some(Boolean));
};

export default {
	name: "library-builder-proposals",
	prefix,
	async handle({ path, method, body, url }) {
		const parts = path.slice(prefix.length).split("/").filter(Boolean).map(decodeURIComponent);
		if (parts[0] === "v1") return undefined;
		if (method === "GET" && parts.length === 1) {
			const proposal = await indexed(parts[0]);
			return proposal ? json({ proposal: publicProposal(proposal) }) : missing();
		}
		if (method === "PUT" && parts.join("/") === "proposals/getMany") {
			const input = await body();
			if (!Array.isArray(input.proposalRids)) return invalid();
			const proposals = await Promise.all(input.proposalRids.map((rid: unknown) => typeof rid === "string" ? indexed(rid) : undefined));
			return json({ proposals: proposals.filter(Boolean).map((p) => publicProposal(p!)) });
		}
		if (parts[1] !== "proposals" || !parts[0]) return undefined;
		const libraryRid = parts[0];
		const writes = method === "POST" && parts[2] !== "by-created-at";
		if (!(await libraryPermits(libraryRid, writes ? WRITE : READ))) return missing();
		await migrate();
		return transaction(async () => {
			await pg`select pg_advisory_xact_lock(hashtext(${namespace}), hashtext(${libraryRid}))`;
			const proposals = await load(libraryRid);
			const input = method === "GET" ? {} : await body();
			if (method === "POST" && parts[2] === "create" && parts.length === 3) {
				const details = input.details;
				if (!details || typeof details.name !== "string" || !details.sourceSandbox || !details.targetSandbox || details.sourceSandbox === details.targetSandbox) return invalid();
				const library = await loadLibrary(libraryRid);
				if (!library?.sandboxes[details.sourceSandbox] || !library.sandboxes[details.targetSandbox]) return missing();
				const id = crypto.randomUUID();
				const rid = `ri.library-builder.main.proposal.${id}`;
				const proposal: Proposal = { id, rid, libraryRid, details, version: 1, status: { type: "open" }, createdAt: new Date().toISOString(), reviews: {}, events: [] };
				event(proposal, "created", details);
				proposals[id] = proposal;
				await kvSet(namespace, libraryRid, proposals);
				await kvSet("library-builder-proposal-index", rid, { libraryRid, id });
				return json({ proposal: publicProposal(proposal) });
			}
			if (method === "POST" && parts[2] === "by-created-at" && parts.length === 3) {
				const offset = Math.max(0, Number(input.pageToken) || 0);
				const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 50));
				const filtered = Object.values(proposals).filter((p) => !input.statusKind || p.status.type.toUpperCase() === input.statusKind.toUpperCase()).filter((p) => !input.sourceSandboxIds?.length || input.sourceSandboxIds.includes(p.details.sourceSandbox)).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
				return json({ proposals: filtered.slice(offset, offset + limit).map(publicProposal), pageToken: offset + limit < filtered.length ? String(offset + limit) : undefined });
			}
			const proposal = proposals[parts[2]];
			if (!proposal) return missing();
			const action = parts[3];
			if (method === "PUT" && action === "events") {
				const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 50));
				const offset = Math.max(0, Number(input.pageToken) || 0);
				const events = [...proposal.events].reverse();
				return json({ events: events.slice(offset, offset + limit), pageToken: offset + limit < events.length ? String(offset + limit) : undefined });
			}
			if (method === "GET" && action === "check-status") {
				const library = await loadLibrary(libraryRid);
				const source = library?.sandboxes[proposal.details.sourceSandbox];
				const target = library?.sandboxes[proposal.details.targetSandbox];
				const sides = library && source && target ? sidesOf(library, proposal) : undefined;
				const failures = [
					!source && "SOURCE_NOT_FOUND",
					!target && "TARGET_NOT_FOUND",
					source?.isArchived && "SOURCE_ARCHIVED",
					target?.isArchived && "TARGET_ARCHIVED",
					proposal.status.type !== "open" && "PROPOSAL_CLOSED",
					library && sides?.isProtected && !(await approvalOf(library, proposal)) && "NOT_APPROVED",
					library && sides && mergeConflicts(library, sides.base, sides.head).length > 0 && "MERGE_CONFLICT",
				].filter(Boolean);
				return json({ canMerge: failures.length === 0, failures, sourceVersionId: source?.version, targetVersionId: target?.version, baseSandboxId: sides?.base.id, headSandboxId: sides?.head.id, approvalCount: Object.values(proposal.reviews).filter((r) => r.decision === "APPROVE").length });
			}
			if (method !== "POST") return undefined;
			if (proposal.status.type !== "open") return conflict();
			if (input.currentVersion != null && input.currentVersion !== proposal.version) return conflict();
			if (action === "merge") {
				if (input.oldVersion != null && input.oldVersion !== proposal.version) return conflict();
				return lockLibrary(libraryRid, WRITE, async (library) => {
					const { base, head, isProtected } = sidesOf(library, proposal);
					if (!base || !head) return missing();
					if (base.isArchived || head.isArchived) return conflict("PipelineBuilder:SandboxIsArchived");
					if (isProtected && !(await approvalOf(library, proposal))) return conflict("PipelineBuilder:SandboxIsProtected", { sandboxId: base.id, proposalId: proposal.id });
					const conflicts = mergeConflicts(library, base, head);
					if (conflicts.length) return conflict("LibraryBuilder:LibraryBuilderEditConflict", { conflicts });
					const merged = await mergeSandboxes(libraryRid, library, base, head, proposal.details.name);
					proposal.status = { type: "merged", merged: { versionId: base.version, userId: currentUser().id, timestamp: new Date().toISOString() } };
					event(proposal, "merged", proposal.status.merged!);
					proposal.version += 1;
					await kvSet(namespace, libraryRid, proposals);
					return json({ proposal: publicProposal(proposal), versionId: base.version, ...merged });
				});
			}
			if (!action) {
				if (!input.details || typeof input.details.name !== "string") return invalid();
				proposal.details = { ...proposal.details, name: input.details.name, description: input.details.description ?? proposal.details.description };
				event(proposal, "updated", input.details);
			} else if (action === "review") {
				if (!["APPROVE", "REQUEST_CHANGES", "COMMENT"].includes(input.decision)) return invalid();
				const library = await loadLibrary(libraryRid);
				const headVersionId = library && sidesOf(library, proposal).head?.version;
				proposal.reviews[currentUser().id] = { decision: input.decision, comment: input.comment, version: proposal.version, headVersionId };
				event(proposal, "reviewed", proposal.reviews[currentUser().id]);
			} else if (action === "close") {
				proposal.status = { type: "closed", closed: { reason: input.reason, userId: currentUser().id, timestamp: new Date().toISOString() } };
				event(proposal, "closed", proposal.status.closed!);
			} else return undefined;
			proposal.version += 1;
			await kvSet(namespace, libraryRid, proposals);
			return json({ proposal: publicProposal(proposal) });
		});
	},
} satisfies Service;
