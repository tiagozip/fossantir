import { kvGet, kvWriter } from "../db";
import { authorize, deniedResponse, READ, WRITE } from "../lib/access";
import { invalidArgument } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { byRid, me, resources } from "../lib/store";
import { json, type Ctx } from "../router";

type Stack = {
	rid: string;
	name: string;
	createdAt: string;
	createdBy: string;
	metadata: Record<string, unknown>;
	parentRid?: string;
	registrationDigest?: string;
	destination?: unknown;
	source?: unknown;
	sourceRid?: string;
	sharedProjects?: Record<string, { projectRid: string; shared: { time: string } }>;
};
const stacks = (await kvGet<Stack[]>("magritte-coordinator", "external-stacks")) ?? [];
const save = kvWriter("magritte-coordinator", "external-stacks", () => stacks);
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "Magritte:ExternalStackNotFound" }, { status: 404 });
const ids = (request: unknown): string[] | undefined => {
	const input = request && typeof request === "object" && !Array.isArray(request) ? request as Record<string, unknown> : {};
	const values = Array.isArray(request) ? request : (input.stackRids ?? input.datasetIds ?? input.datasetRids ?? input.rids);
	return Array.isArray(values) && values.every((value) => typeof value === "string") ? values : undefined;
};
const denied = () => json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, { status: 403 });
const canManage = (stack: Stack) => currentUser().isAdmin || stack.createdBy === currentUser().id;
const mine = () => stacks.filter(canManage);
const digest = (value: string) => new Bun.CryptoHasher("sha256").update(value).digest("hex");
const view = (item: Stack) => ({ rid: item.rid, name: item.name, stackName: item.name, parentRid: item.parentRid, createdAt: item.createdAt, createdBy: item.createdBy, metadata: item.metadata, sourceRid: item.sourceRid, sourceMetadata: item.source, destinationMetadata: item.destination, registeredAsDestination: !!item.destination, registeredAsSource: !!item.source });

const inProject = (rid: string, projectRid: string) => {
	const seen = new Set<string>();
	let current = byRid(rid)?.parent ?? null;
	while (current && !seen.has(current)) {
		if (current === projectRid) return true;
		seen.add(current);
		current = byRid(current)?.parent ?? null;
	}
	return false;
};
const synchronizedDatasets = (stack: Stack) => {
	const shared = Object.keys(stack.sharedProjects ?? {});
	const discovered = resources.filter((item) => item.type === "dataset" && shared.some((projectRid) => inProject(item.rid, projectRid)));
	const destination = stack.destination && typeof stack.destination === "object" && !Array.isArray(stack.destination)
		? stack.destination as Record<string, unknown> : {};
	const extra = Array.isArray(destination.synchronizedDatasetIds)
		? destination.synchronizedDatasetIds.filter((id: unknown): id is string => typeof id === "string")
		: [];
	const byId = new Map(discovered.map((item) => [item.rid, { datasetId: item.rid, name: item.name, stackRid: stack.rid }]));
	for (const id of extra) if (!byId.has(id)) byId.set(id, { datasetId: id, name: byRid(id)?.name ?? id, stackRid: stack.rid });
	return byId;
};

export const handleExternalStackSharing = async (ctx: Pick<Ctx, "body" | "method">, parts: string[]) => {
	const [, stackRid, third, projectRid, action] = parts;
	if (ctx.method === "POST" && stackRid === "get-projects-shared-with-destination-stacks") {
		const req = (await ctx.body()) ?? {};
		const requested = ids(req);
		if (!requested) return invalidArgument();
		return json({
			sharedProjectsPerStack: Object.fromEntries(
				mine().filter((item) => requested.includes(item.rid)).map((item) => [item.rid, { sharedProjects: item.sharedProjects ?? {} }]),
			),
		});
	}
	const stack = stacks.find((item) => item.rid === stackRid);
	if (!stack) return missing();
	const decision = await authorize(stackRid, READ);
	if (!decision.allowed) return deniedResponse(decision);
	if (!canManage(stack)) return denied();
	const datasets = synchronizedDatasets(stack);
	if (ctx.method === "GET" && third === "synchronized-dataset-ids" && projectRid === "all") return json([...datasets.keys()]);
	if (ctx.method === "POST" && third === "bulk-load-synchronized-datasets") {
		const requested = ids(await ctx.body());
		if (!requested) return invalidArgument();
		return json(Object.fromEntries(requested.filter((id) => datasets.has(id)).map((id) => [id, datasets.get(id)])));
	}
	if (ctx.method === "POST" && third === "project" && projectRid && (action === "share" || action === "unshare")) {
		if (!stack.destination) return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, { status: 400 });
		const project = byRid(projectRid);
		if (!project || project.type !== "compass-project") return json({ errorCode: "NOT_FOUND", errorName: "Compass:NotFound" }, { status: 404 });
		const allowed = await authorize(projectRid, WRITE);
		if (!allowed.allowed) return deniedResponse(allowed);
		stack.sharedProjects ??= {};
		if (action === "share") stack.sharedProjects[projectRid] ??= { projectRid, shared: { time: new Date().toISOString() } };
		else delete stack.sharedProjects[projectRid];
		await save();
		return json({ stackRid, projectRid, shared: action === "share" });
	}
	return undefined;
};

export const handleExternalStacks = async (ctx: Pick<Ctx, "body" | "method" | "url">, parts: string[], addSource: (req: Record<string, unknown>) => Promise<{rid: string}>) => {
	const [, second, third] = parts;
	if (ctx.method === "GET" && second === "front-end-preload-info") {
		const visible = mine();
		return json({ externalStacks: visible.map((item) => item.rid), stacks: visible.map(view), canCreateExternalStacks: true, enabledAsSource: true, enabledAsDestination: true });
	}
	if (ctx.method === "GET" && second === "rids" && third === "all") return json({ rids: mine().map((item) => item.rid) });
	if (ctx.method === "POST" && second === "metadata" && third === "bulk-load") {
		const requested = ids(await ctx.body());
		if (!requested) return invalidArgument();
		return json({ metadata: Object.fromEntries(mine().filter((item) => requested.includes(item.rid)).map((item) => [item.rid, view(item)])) });
	}
	if (ctx.method === "POST" && second === "create") {
		const req = (await ctx.body()) ?? {};
		const stack: Stack = {
			rid: `ri.magritte.main.external-stack.${crypto.randomUUID()}`,
			name: String(req.stackName ?? req.name ?? req.displayName ?? "Untitled stack"),
			parentRid: typeof req.parentRid === "string" ? req.parentRid : undefined,
			createdAt: new Date().toISOString(),
			createdBy: me.id,
			metadata: req.metadata ?? {},
		};
		stacks.push(stack);
		await save();
		return json({ stackRid: stack.rid });
	}
	if (!second || ctx.method !== "POST" || parts.length !== 3 || !["generate-secret-for-registration-as-destination", "register-as-destination", "register-as-source", "create-magritte-source-v2"].includes(third)) return undefined;
	const stack = stacks.find((item) => item.rid === second);
	if (!stack) return missing();
	if (!canManage(stack)) return denied();
	if (third === "generate-secret-for-registration-as-destination") {
		const secret = crypto.randomUUID();
		stack.registrationDigest = digest(secret);
		await save();
		return json({ stackRid: stack.rid, secret, sourceMagritteCoordinatorServiceConfiguration: { uris: [new URL("/magritte-coordinator/api", ctx.url).href] } });
	}
	if (third === "register-as-destination") {
		const req = (await ctx.body()) ?? {};
		const { secret, registrationSecret, ...destination } = req;
		const provided = secret ?? registrationSecret;
		if (provided !== undefined && (!stack.registrationDigest || typeof provided !== "string" || digest(provided) !== stack.registrationDigest))
			return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, { status: 403 });
		if (provided !== undefined) delete stack.registrationDigest;
		stack.destination = { ...destination, registrationCompleted: true };
		await save();
		return json({ rid: stack.rid, registered: true });
	}
	if (third === "register-as-source") {
		const { secret: providedSecret, registrationSecret, ...source } = (await ctx.body()) ?? {};
		const secret = providedSecret ?? registrationSecret;
		const upstream = stacks.find((item) => item.rid === source.destinationStackRidOnSourceStack);
		if (source.destinationStackRidOnSourceStack) {
			if (!upstream) return missing();
			if (typeof secret !== "string" || digest(secret) !== upstream.registrationDigest) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
			delete upstream.registrationDigest;
			upstream.destination = { registrationCompleted: true };
		}
		stack.source = source;
		await save();
		return json({ rid: stack.rid, registered: true });
	}
	if (third === "create-magritte-source-v2") {
		const req = (await ctx.body()) ?? {};
		const source = await addSource({ ...req, name: req.name ?? stack.name, source: { ...req.source, type: req.source?.type ?? "external-stack", stackRid: stack.rid } });
		stack.sourceRid = source.rid;
		await save();
		return json(source.rid);
	}
	return undefined;
};
