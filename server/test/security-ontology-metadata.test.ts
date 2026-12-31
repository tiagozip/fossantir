import { afterAll, beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";

const suffix = crypto.randomUUID().slice(0, 8);
let user: CurrentUser;
const previous = process.env.FOSSANTIR_ENFORCE_AUTHZ;

beforeAll(async () => {
	process.env.FOSSANTIR_ENFORCE_AUTHZ = "1";
	await loadServices();
	const u = await createUser({ username: `sec-om-${suffix}`, isAdmin: false });
	user = { id: u.id, username: u.username, displayName: u.username, email: "", isAdmin: false };
});

afterAll(() => {
	if (previous === undefined) delete process.env.FOSSANTIR_ENFORCE_AUTHZ;
	else process.env.FOSSANTIR_ENFORCE_AUTHZ = previous;
});

const call = (method: string, path: string, data?: unknown) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${path}`);
		const req = new Request(url, {
			method,
			headers: data === undefined ? {} : { "content-type": "application/json" },
			body: data === undefined ? undefined : JSON.stringify(data),
		});
		return (await dispatch(req, url, url.pathname)) ?? new Response(null, { status: 404 });
	});

const ontologyRid = "ri.ontology.main.ontology.fossantir";

test("a non-admin cannot mutate the shared ontology record", async () => {
	expect((await call("POST", `/ontology-metadata/api/ontology/v2/update/${ontologyRid}`, { displayName: "pwned" })).status).toBe(403);
	expect((await call("POST", `/ontology-metadata/api/ontology/v2/delete/${ontologyRid}`, {})).status).toBe(403);
	expect((await call("POST", "/ontology-metadata/api/ontology/v2/create", { apiName: "evil", displayName: "evil" })).status).toBe(403);
	const load = await call("POST", "/ontology-metadata/api/ontology/v2/load", { ontologyRid });
	expect((await load.json()).displayName).toBe("fossantir");
});

test("a non-admin cannot modify the shared ontology schema", async () => {
	const group = `probe_tg_${suffix}`;
	const modify = await call("POST", "/ontology-metadata/api/ontology/v2/modify", {
		typeGroupsToCreate: { [group]: { displayMetadata: { displayName: "G" } } },
	});
	expect(modify.status).toBe(403);
});

test("a non-admin cannot create ontology branches or change their locks and markings", async () => {
	expect((await call("POST", `/ontology-metadata/api/ontology/branch/${ontologyRid}/createBranch`, { displayName: "b" })).status).toBe(403);
	expect((await call("PUT", "/ontology-metadata/api/ontology/branch/setLock/ri.ontology.main.branch.x", true)).status).toBe(403);
	expect((await call("PUT", "/ontology-metadata/api/ontology/branch/setBranchOrganizationMarkings", { organizationRidByOntologyBranchRid: { "ri.ontology.main.branch.x": "evil" } })).status).toBe(403);
});

test("a non-admin cannot create, rewrite or delete shared ontology interface resources", async () => {
	const id = `sec-res-${suffix}`;
	const created = await userContext.run(
		{ ...user, id: "78cdaabc-5f0d-49d8-a4c1-5251f635f027", isAdmin: true },
		async () => {
			const url = new URL("http://localhost/ai-fde/api/ontology/resource");
			const req = new Request(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, type: "jar", bytes: "GOOD" }) });
			return dispatch(req, url, url.pathname);
		},
	);
	expect(created?.status).toBe(200);
	expect((await call("PUT", "/ai-fde/api/ontology/resource", { id: `${id}-evil`, type: "jar", bytes: "EVIL" })).status).toBe(403);
	expect((await call("PUT", `/ai-fde/api/ontology/resource/${id}`, { bytes: "EVIL", createdBy: user.id })).status).toBe(403);
	expect((await call("PUT", `/ai-fde/api/ontology/resource/${id}/deleted-status?deleted=true`)).status).toBe(403);
	const listed = await (await call("GET", "/ai-fde/api/ontology/resource/type?type=jar")).json();
	const stored = listed.find((item: { id: string }) => item.id === id);
	expect(stored.bytes).toBe("GOOD");
	expect(stored.createdBy).toBe("78cdaabc-5f0d-49d8-a4c1-5251f635f027");
});

test("a non-admin cannot trash ontology link types or retag ungoverned entities", async () => {
	const { allLinkTypes } = await import("../services/ontology-metadata");
	const link = (allLinkTypes()[0] as { rid: string } | undefined)?.rid ?? "ri.ontology.main.link-type.flight-origin-airport";
	const trashed = await call("POST", "/ontology-metadata/api/ontology/v2/trash", { entityRids: [link] });
	expect(trashed.status).toBe(403);
	expect((allLinkTypes() as { rid: string }[]).some((item) => item.rid === link)).toBe(allLinkTypes().length > 0);
	expect((await call("POST", "/ontology-metadata/api/ontology/v2/untrash", { entityRids: [link] })).status).toBe(403);
	expect((await call("PUT", "/ontology-metadata/api/ontology/v2/updateEntityCompassTags", { operations: { [link]: { anything: "REMOVE" } } })).status).toBe(403);
});

test("a non-admin cannot write associations, packages or gotham eligibility on the shared ontology", async () => {
	const entity = { type: "objectTypeRid", objectTypeRid: `ri.ontology.main.object-type.sec-${suffix}` };
	const resource = { type: "compassResource", compassResource: { rid: `ri.compass.main.folder.sec-${suffix}` } };
	const association = { ontologyEntityRid: entity, associatedResourceIdentifier: resource };
	expect((await call("PUT", `/ontology-metadata/api/association/ontology/${ontologyRid}/createOntologyEntityAssociation`, association)).status).toBe(403);
	expect((await call("PUT", `/ontology-metadata/api/association/ontology/${ontologyRid}/deleteOntologyEntityAssociations`, { ontologyAssociationIdentifiers: [association] })).status).toBe(403);
	const owner = { type: "compassProject", compassProject: `ri.compass.main.project.sec-${suffix}` };
	expect((await call("PUT", `/ontology-metadata/api/ontology/packages/${ontologyRid}/create`, { owningResource: owner })).status).toBe(403);
	expect((await call("PUT", `/ai-fde/api/ontology/packages/${ontologyRid}/create`, { owningResource: owner })).status).toBe(403);
	expect((await call("PUT", "/ontology-metadata/api/ontology/typemapping/checkTranslationEligibility", { objectTypeUris: ["gotham://object/flights"] })).status).toBe(403);
	const list = await (await call("GET", `/ai-fde/api/ontology/packages/${ontologyRid}/packages`)).json();
	expect(JSON.stringify(list)).not.toContain(`sec-${suffix}`);
});

test("associations on real ontology entities and compass resources still require write access", async () => {
	const { createResource } = await import("../lib/access");
	const victim = await createUser({ username: `sec-om-victim-${suffix}`, isAdmin: false });
	const victimUser: CurrentUser = { id: victim.id, username: victim.username, displayName: victim.username, email: "", isAdmin: false };
	const folder = await userContext.run(victimUser, async () => {
		const url = new URL("http://localhost/compass/api/folders");
		const req = new Request(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: `victim-${suffix}`, parentId: "ri.compass.main.folder.0" }) });
		const r = await dispatch(req, url, url.pathname);
		return r ? r.json() : undefined;
	});
	expect(folder?.rid).toBeTruthy();
	const entity = { type: "objectTypeRid", objectTypeRid: "ri.ontology.main.object-type.flights" };
	const resource = { type: "compassResource", compassResource: { rid: folder.rid } };
	const association = { ontologyEntityRid: entity, associatedResourceIdentifier: resource };
	const created = await call("PUT", `/ontology-metadata/api/association/ontology/${ontologyRid}/createOntologyEntityAssociation`, association);
	expect(created.status).toBe(403);
});
