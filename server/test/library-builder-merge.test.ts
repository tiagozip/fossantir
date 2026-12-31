import { expect, test } from "bun:test";
import { changeMembers, createGroup, createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import libraryService from "../services/library-builder";
import policyService from "../services/library-builder-approval-policy";
import proposalsService from "../services/library-builder-proposals";

const call = async (method: string, path: string, input: unknown = {}) => {
	const url = new URL(`http://localhost/ai-fde/api${path}`);
	const service = path.endsWith("/library-approval-policy/v1") ? policyService : path.includes("/v1/") ? libraryService : proposalsService;
	const response = await service.handle({ url, path: url.pathname, method, req: new Request(url), body: async () => input });
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, value: await response.json() };
};
const read = async (method: string, path: string, input: unknown = {}) => {
	const { status, value } = await call(method, path, input);
	expect(status).toBe(200);
	return value;
};
const member = async (name: string): Promise<CurrentUser> => {
	const { id, username } = await createUser({ username: `${name}-${crypto.randomUUID().slice(0, 8)}`, isAdmin: true });
	return { id, username, displayName: username, email: "", isAdmin: true };
};
const outsider = async (): Promise<CurrentUser> => ({ ...(await member("outsider")), isAdmin: false });

const expression = (id: string, body: string) => ({ definition: { id }, body });
const snapshot = (...expressions: unknown[]) => ({ expressions, transforms: [], arguments: {} });

const setup = async (details: (main: string, change: string) => object = (main, change) => ({ sourceSandbox: main, targetSandbox: change })) => {
	const created = await read("POST", "/library-builder/v1/create", { name: "Merge library" });
	const rid = created.libraryDetails.rid as string;
	const main = created.initialSandbox.id as string;
	const push = async (sandboxId: string, librarySnapshot: unknown) => {
		const { sandboxes } = await read("GET", `/library-builder/v1/${rid}/sandboxes/get/all`);
		const { version } = sandboxes.find((item: { id: string }) => item.id === sandboxId);
		return call("POST", `/library-builder/v1/${rid}/sandboxes/${sandboxId}/push`, { currentVersionId: version, librarySnapshot });
	};
	await push(main, snapshot(expression("a", "1")));
	const change = (await read("POST", `/library-builder/v1/${rid}/sandboxes/create`, { name: "change", fromSandbox: main })).sandbox.id as string;
	const protect = (protectedSandboxes: string[]) => read("POST", `/library-builder/v1/${rid}/settings`, { newSettings: { protectedSandboxes } });
	const propose = async () => {
		const { proposal } = await read("POST", `/library-builder/${rid}/proposals/create`, { details: { name: "Merging change into master", description: "", ...details(main, change) } });
		const path = `/library-builder/${rid}/proposals/${proposal.id}`;
		return { merge: (input?: unknown) => call("POST", `${path}/merge`, input), approve: (decision = "APPROVE") => read("POST", `${path}/review`, { decision }), check: () => read("GET", `${path}/check-status`), get: async () => (await read("GET", `/library-builder/${proposal.rid}`)).proposal, events: async () => (await read("PUT", `${path}/events`)).events };
	};
	const head = (sandboxId: string) => read("PUT", "/library-builder/v1/sandboxes/get-with-snapshot", { libraryRid: rid, sandboxId });
	const policy = (value: unknown) => read("POST", `/${rid}/library-approval-policy/v1`, { policy: value });
	return { rid, main, change, push, protect, propose, head, policy };
};

test("an approved proposal merges into a protected sandbox, an unapproved one does not", async () => {
	const { main, change, push, protect, propose, head } = await setup();
	await push(main, snapshot(expression("a", "1"), expression("b", "main")));
	await push(change, snapshot(expression("a", "2")));
	await protect([main]);
	expect((await push(main, snapshot())).value.errorName).toBe("PipelineBuilder:SandboxIsProtected");
	const proposal = await propose();
	expect(await proposal.check()).toMatchObject({ canMerge: false, failures: ["NOT_APPROVED"], baseSandboxId: main, headSandboxId: change });
	expect(await proposal.merge()).toMatchObject({ status: 409, value: { errorName: "PipelineBuilder:SandboxIsProtected" } });
	await proposal.approve();
	expect((await proposal.check()).canMerge).toBe(true);
	expect(await userContext.run(await outsider(), () => proposal.merge())).toMatchObject({ status: 404 });
	const { value } = await proposal.merge();
	const merged = await head(main);
	expect(merged.version.versionId).toBe(value.versionId);
	expect(merged.snapshot.expressions.toSorted((x: any, y: any) => x.definition.id.localeCompare(y.definition.id))).toEqual([expression("a", "2"), expression("b", "main")]);
	expect((await head(change)).snapshot).toEqual(snapshot(expression("a", "2")));
	expect((await proposal.get()).status).toMatchObject({ type: "merged", merged: { versionId: value.versionId } });
	expect((await proposal.events())[0].type).toBe("merged");
	expect((await proposal.merge()).status).toBe(409);
});

test("a change pushed after an approval needs a new approval, and later merges build on the last one", async () => {
	const { main, change, push, protect, propose, head } = await setup((base, branch) => ({ sourceSandbox: branch, targetSandbox: base }));
	await protect([main]);
	await push(change, snapshot(expression("a", "2")));
	const first = await propose();
	await first.approve();
	await push(change, snapshot(expression("a", "3")));
	expect((await first.merge()).status).toBe(409);
	await first.approve();
	expect((await first.merge()).status).toBe(200);
	expect((await head(main)).snapshot).toEqual(snapshot(expression("a", "3")));
	await push(change, snapshot(expression("a", "4")));
	const second = await propose();
	await second.approve("REQUEST_CHANGES");
	expect((await second.merge()).status).toBe(409);
	await second.approve();
	expect((await second.merge()).status).toBe(200);
	expect((await head(main)).snapshot).toEqual(snapshot(expression("a", "4")));
});

test("conflicting changes and archived sandboxes are refused and leave the sandbox alone", async () => {
	const { rid, main, change, push, protect, propose, head } = await setup();
	await push(main, snapshot(expression("a", "main")));
	await push(change, snapshot(expression("a", "change")));
	await protect([main]);
	const proposal = await propose();
	await proposal.approve();
	expect((await proposal.check()).failures).toEqual(["MERGE_CONFLICT"]);
	const refused = await proposal.merge();
	expect(refused).toMatchObject({ status: 409, value: { errorName: "LibraryBuilder:LibraryBuilderEditConflict", parameters: { conflicts: ["expressions[definition:a].body"] } } });
	expect((await head(main)).snapshot).toEqual(snapshot(expression("a", "main")));
	await read("POST", `/library-builder/v1/${rid}/sandboxes/archive`, { sandboxesToArchive: [change] });
	expect((await proposal.merge()).value.errorName).toBe("PipelineBuilder:SandboxIsArchived");
});

test("the library approval policy decides whose approval counts", async () => {
	const { rid, main, change, push, protect, propose, policy } = await setup();
	const [author, reviewer, lead] = [await member("author"), await member("reviewer"), await member("lead")];
	const group = await createGroup(`leads-${crypto.randomUUID().slice(0, 8)}`);
	await changeMembers(group.id, [lead.id], []);
	await protect([main]);
	await userContext.run(author, () => push(change, snapshot(expression("a", "2"))));
	const { version } = await read("PUT", "/library-builder/v1/sandboxes/get-with-snapshot", { libraryRid: rid, sandboxId: main });
	const { sandbox } = await read("PUT", "/library-builder/v1/sandboxes/get-with-snapshot", { libraryRid: rid, sandboxId: change });
	await read("POST", `/library-builder/v1/${rid}/sandboxes/${change}/rebase`, { currentVersionId: sandbox.version, versionToRebaseOnto: version.versionId });
	const proposal = await propose();
	const canMerge = async () => (await proposal.check()).canMerge;

	await policy({ type: "none", none: {} });
	expect(await canMerge()).toBe(true);
	await policy({ type: "editors", editors: { contributorsCanApprove: false } });
	await userContext.run(author, () => proposal.approve());
	expect(await canMerge()).toBe(false);
	await userContext.run(reviewer, () => proposal.approve());
	expect(await canMerge()).toBe(true);

	const approvals = [{ type: "user", user: { user: reviewer.id } }, { type: "group", group: { groupId: group.id } }];
	await policy({ type: "custom", custom: { type: "any", any: { approvals, contributorsCanApprove: false } } });
	expect(await canMerge()).toBe(true);
	await policy({ type: "custom", custom: { type: "all", all: { approvals, contributorsCanApprove: false } } });
	expect(await canMerge()).toBe(false);
	await userContext.run(lead, () => proposal.approve());
	expect((await proposal.merge()).status).toBe(200);
});
