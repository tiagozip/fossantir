import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import marketplaceInstall, {
	allJobDrafts,
	installationByRid,
	jobDraftByRid,
} from "../services/marketplace-install";

const suffix = crypto.randomUUID().slice(0, 8);

const as = (user: { id: string; username: string }, isAdmin = false): CurrentUser => ({
	id: user.id,
	username: user.username,
	displayName: user.username,
	email: "",
	isAdmin,
});

let owner: CurrentUser;
let attacker: CurrentUser;

const call = async (user: CurrentUser, path: string, method: string, payload?: unknown) => {
	const url = new URL(`http://localhost/marketplace/api${path}`);
	const response = await userContext.run(user, () =>
		marketplaceInstall.handle({
			req: new Request(url, { method }),
			url,
			path: url.pathname,
			method,
			body: async () => payload,
		}),
	);
	if (!response) throw new Error(`Unhandled ${method} ${path}`);
	return { status: response.status, data: await response.json() };
};

const register = (user: CurrentUser) =>
	call(user, "/block-set-installation/register", "POST", {
		marketplaceRid: "ri.marketplace.main.marketplace.demo",
		blockSetId: "flight-operations",
		installLocation: { compass: { compassFolderRid: "ri.compass.main.folder.proj-demo" } },
		installationSuffix: `authz-${suffix}`,
	});

beforeAll(async () => {
	const a = await createUser({ username: `mi-owner-${suffix}`, isAdmin: false });
	const b = await createUser({ username: `mi-attacker-${suffix}`, isAdmin: false });
	owner = as(a);
	attacker = as(b);
});

test("another user cannot read or mutate someone else's installation", async () => {
	const installationRid = (await register(owner)).data.installationRid as string;
	expect(installationByRid(installationRid)?.createdBy).toBe(owner.id);

	expect((await call(attacker, `/block-set-installation/metadata/${installationRid}`, "GET")).status).toBe(404);
	expect((await call(attacker, `/block-installation/v2/block-set-installations/${installationRid}`, "GET")).status).toBe(404);
	expect((await call(attacker, `/block-installation/v2/block-set-installations/${installationRid}/capabilities`, "GET")).status).toBe(404);
	expect((await call(attacker, `/block-installation/v2/block-set-installations/${installationRid}/set-immutability`, "POST", { immutability: "IMMUTABLE" })).status).toBe(404);
	expect((await call(attacker, `/block-set-installation/${installationRid}/detach`, "POST", { outputShapesToDetach: [] })).status).toBe(404);

	const moved = await call(attacker, "/block-set-installation/move", "POST", {
		blockSetInstallationRids: [installationRid],
		marketplaceRid: "ri.marketplace.main.marketplace.aipnow-reference-resources",
	});
	expect(moved.data.moved).toEqual([]);
	expect(installationByRid(installationRid)?.storeRid).toBe("ri.marketplace.main.marketplace.demo");

	const uninstalled = await call(attacker, `/block-set-installation/${installationRid}/uninstall`, "POST", {});
	expect(uninstalled.status).toBe(404);
	expect(installationByRid(installationRid)).toBeDefined();

	expect((await call(owner, `/block-set-installation/metadata/${installationRid}`, "GET")).status).toBe(200);
	expect((await call(owner, `/block-set-installation/${installationRid}/uninstall`, "POST", {})).status).toBe(200);
	expect(installationByRid(installationRid)).toBeUndefined();
});

test("installation listings only show the caller's own installations", async () => {
	const mine = (await register(owner)).data.installationRid as string;
	const listed = await call(attacker, "/block-installation/v2/block-set-installations", "GET");
	expect(listed.data.blockSetInstallations.map((item: { rid: string }) => item.rid)).not.toContain(mine);
	const metadata = await call(attacker, "/block-set-installation/metadata", "GET");
	expect(metadata.data.values.map((item: { blockSetInstallationRid: string }) => item.blockSetInstallationRid)).not.toContain(mine);
	const own = await call(owner, "/block-installation/v2/block-set-installations", "GET");
	expect(own.data.blockSetInstallations.map((item: { rid: string }) => item.rid)).toContain(mine);
	await call(owner, `/block-set-installation/${mine}/uninstall`, "POST", {});
});

test("another user cannot read, change, submit or delete someone else's job draft", async () => {
	const installationRid = (await register(owner)).data.installationRid as string;
	const draftRid = (await call(owner, "/installation-job-draft", "POST", { installations: [{ installationRid }], name: `draft-${suffix}` })).data.jobDraftRid as string;

	expect((await call(attacker, `/installation-job-draft/${draftRid}`, "GET")).status).toBe(404);
	expect((await call(attacker, `/installation-job-draft/${draftRid}/metadata`, "GET")).status).toBe(404);
	expect((await call(attacker, `/installation-job-draft/${draftRid}/resolved`, "GET")).status).toBe(404);
	expect((await call(attacker, `/installation-job-draft/${draftRid}/copy`, "POST", {})).status).toBe(404);
	expect((await call(attacker, `/installation-job-draft/${draftRid}`, "PUT", { name: "stolen" })).status).toBe(404);
	expect(jobDraftByRid(draftRid)?.name).toBe(`draft-${suffix}`);

	const listed = await call(attacker, "/installation-job-draft/list", "GET");
	expect(listed.data.jobDrafts).not.toContain(draftRid);

	expect((await call(attacker, `/installation-job-draft/${draftRid}/submit`, "POST", {})).status).toBe(404);
	expect(installationByRid(installationRid)?.isDraftOnly).toBe(true);
	expect((await call(attacker, `/installation-job-draft/${draftRid}`, "DELETE")).status).toBe(404);
	expect(allJobDrafts().some((draft) => draft.rid === draftRid)).toBe(true);

	expect((await call(owner, `/installation-job-draft/${draftRid}`, "GET")).status).toBe(200);
	expect((await call(owner, `/installation-job-draft/${draftRid}/submit`, "POST", {})).status).toBe(200);
	expect(installationByRid(installationRid)?.isDraftOnly).toBe(false);
	await call(owner, `/block-set-installation/${installationRid}/uninstall`, "POST", {});
});

test("another user's draft cannot be extended with their installation", async () => {
	const installationRid = (await register(owner)).data.installationRid as string;
	const draftRid = (await call(attacker, "/installation-job-draft", "POST", { installations: [], name: `attacker-${suffix}` })).data.jobDraftRid as string;
	const modified = await call(attacker, `/installation-job-draft/${draftRid}/installations/modify`, "POST", {
		add: [{ installationRid }],
	});
	expect(modified.status).toBe(400);
	expect(jobDraftByRid(draftRid)?.installations).toEqual([]);
	await call(attacker, `/installation-job-draft/${draftRid}`, "DELETE");
	await call(owner, `/block-set-installation/${installationRid}/uninstall`, "POST", {});
});

test("another user cannot cancel or retry someone else's installation job", async () => {
	const installationRid = (await register(owner)).data.installationRid as string;
	const jobRid = installationByRid(installationRid)?.jobRid as string;
	expect((await call(attacker, `/block-set-installation/jobs/${jobRid}`, "GET")).status).toBe(404);
	expect((await call(attacker, `/block-set-installation/cancel-jobs/${jobRid}`, "POST", {})).status).toBe(404);
	expect((await call(attacker, `/block-set-installation/jobs/${jobRid}/retry`, "POST", {})).status).toBe(404);
	expect(installationByRid(installationRid)?.jobStatus).toBeUndefined();
	expect(installationByRid(installationRid)?.jobRid).toBe(jobRid);
	expect((await call(owner, `/block-set-installation/cancel-jobs/${jobRid}`, "POST", {})).status).toBe(200);
	await call(owner, `/block-set-installation/${installationRid}/uninstall`, "POST", {});
});
