import { kvGet, kvSet, pg, transaction } from "../db";
import { can } from "../lib/authz";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { authorize } from "../lib/access";
import { canViewOntology } from "../lib/ontology-registry";
import { packageMembers } from "../lib/ontology-permission-projects";
import { json, type Service } from "../router";

type OwningResource = { type: string; compassProject?: string };
type Package = { packageRid: string; ontologyRid: string; owningResource: OwningResource };
const namespace = "ontology-packages";
const load = async () => (await kvGet<Record<string, Package>>(namespace, "registry")) ?? {};
const loadVisible = async () => {
	const packages = Object.entries(await load());
	const visible = await Promise.all(packages.map(async ([, item]) =>
		(await canViewOntology(item.ontologyRid)) && (await authorize(item.owningResource.compassProject ?? "")).allowed));
	return Object.fromEntries(packages.filter((_package, index) => visible[index]));
};
const ownerKey = (owner: OwningResource) => `${owner?.type}:${owner?.compassProject}`;

const mount = (prefix: string): Service => ({
	name: "ontology-packages",
	prefix,
	handle: async ({ path, method, body }) => {
		const rest = path.slice(prefix.length);
		const create = rest.match(/^\/([^/]+)\/create$/);
		if (create && method === "PUT") {
			const request = await body();
			const owner = request?.owningResource;
			if (owner?.type !== "compassProject" || typeof owner.compassProject !== "string" || !owner.compassProject.startsWith("ri."))
				return json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
			const ontologyRid = decodeURIComponent(create[1]);
			if (!(await can(currentUser().id, ontologyRid, "ontology:edit"))) return permissionDenied();
			await load();
			return transaction(async () => {
				await pg`select pg_advisory_xact_lock(hashtext(${namespace}))`;
				const packages = await load();
				const existing = Object.values(packages).find((item) => item.ontologyRid === ontologyRid && ownerKey(item.owningResource) === ownerKey(owner));
				if (existing) return json({ packageRid: existing.packageRid });
				const packageRid = `ri.ontology.main.package.${crypto.randomUUID()}`;
				packages[packageRid] = { packageRid, ontologyRid, owningResource: owner };
				await kvSet(namespace, "registry", packages);
				return json({ packageRid });
			});
		}
		const listing = rest.match(/^\/([^/]+)\/packages$/);
		if (listing && method === "GET") {
			const ontology = decodeURIComponent(listing[1]);
			return json({ packages: Object.fromEntries(Object.entries(await loadVisible()).filter(([, item]) => item.ontologyRid === ontology)) });
		}
		const entities = rest.match(/^\/([^/]+)\/entities$/);
		if (entities && method === "GET") {
			const rid = decodeURIComponent(entities[1]);
			if (!(await loadVisible())[rid]) return json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
			return json({ entityRids: await packageMembers(rid) });
		}
		if (rest === "/batchGetPackages" && method === "POST") {
			const request = await body();
			const packages = await loadVisible();
			const rids: string[] = request?.packageRids ?? [];
			return json({ packages: Object.fromEntries(rids.filter((rid) => packages[rid]).map((rid) => [rid, packages[rid]])) });
		}
		if (rest === "/packagesForOwningResources" && method === "PUT") {
			const request = await body();
			const owners: OwningResource[] = request?.owningResources ?? [];
			const keys = new Set(owners.map(ownerKey));
			return json({ packages: Object.fromEntries(Object.entries(await loadVisible()).filter(([, item]) => keys.has(ownerKey(item.owningResource)))) });
		}
	},
});

export default mount("/ai-fde/api/ontology/packages");
export const metadataPackages = mount("/ontology-metadata/api/ontology/packages");
