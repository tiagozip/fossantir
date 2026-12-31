import { kvGet, kvSet } from "../db";
import { permissionDenied } from "../lib/conjure";
import { currentUser } from "../lib/current-user";
import { org } from "../lib/store";
import { type Ctx, json, type Service } from "../router";

type Space = {
	spaceId: string;
	rid: string;
	name: string;
	owningOrganizationRid: string;
	domains: string[];
	markings: string[];
	isPublic: boolean;
	isHidden: boolean;
	managementOverridesEnabled: boolean;
	registeredForDeletion: boolean;
};
const prefix = "/ai-fde/api/space";
const make = (spaceId: string, name: string, isPublic = false): Space => ({
	spaceId, rid: `ri.control-panel.main.space.${spaceId}`, name,
	owningOrganizationRid: org.rid, domains: ["localhost"], markings: [],
	isPublic, isHidden: false, managementOverridesEnabled: false, registeredForDeletion: false,
});
const read = async () => {
	const saved = await kvGet<Space[]>("space", "spaces");
	if (saved) return saved;
	const spaces = [make("legacy", "Legacy"), make("public", "Public", true)];
	await kvSet("space", "spaces", spaces);
	return spaces;
};
const missing = () => json({ errorCode: "NOT_FOUND", errorName: "Default:NotFound" }, 404);
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
const strings = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.map(String))] : [];

const handle = async ({ path, method, url, body }: Ctx) => {
	const rest = path.slice(prefix.length);
	const mutating = method === "PUT" || method === "DELETE" || (method === "POST" && (rest === "/create" || rest === "/legacy-space/markings"));
	if (mutating && !currentUser().isAdmin) return permissionDenied();
	const spaces = await read();
	const save = () => kvSet("space", "spaces", spaces);
	if (method === "GET" && (rest === "/all" || rest === "/all-non-public")) {
		const values = spaces.filter((space) => rest === "/all" || !space.isPublic);
		const offset = Math.max(0, Number(url.searchParams.get("pageToken")) || 0);
		const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get("limit")) || 100));
		return json({ spaces: values.slice(offset, offset + limit), nextPageToken: offset + limit < values.length ? String(offset + limit) : null });
	}
	if (method === "POST" && rest === "/create") {
		const input = await body();
		if (!input || typeof input.name !== "string" || !input.name.trim()) return invalid();
		const space = { ...make(crypto.randomUUID(), input.name), owningOrganizationRid: String(input.owningOrganizationRid ?? org.rid), domains: input.domains ? strings(input.domains) : ["localhost"], markings: strings(input.markings), managementOverridesEnabled: Boolean(input.managementOverridesEnabled) };
		spaces.push(space);
		await save();
		return json(space);
	}
	if (method === "GET" && (rest === "/legacy-space" || rest === "/public-space")) return json(spaces.find((space) => space.spaceId === (rest === "/legacy-space" ? "legacy" : "public")));
	if (method === "PUT" && rest === "/legacy-space/hidden") {
		const legacy = spaces.find((space) => space.spaceId === "legacy");
		if (!legacy) return missing();
		legacy.isHidden = url.searchParams.get("value") === "true";
		await save();
		return json({});
	}
	if (method === "POST" && rest === "/legacy-space/markings") {
		const legacy = spaces.find((space) => space.spaceId === "legacy");
		if (!legacy) return missing();
		legacy.markings = [...new Set(spaces.filter((space) => !space.isPublic).flatMap((space) => space.markings))];
		await save();
		return json({});
	}
	if (method === "POST" && rest === "/single-owned-by-organization") {
		const input = await body();
		const found = spaces.filter((space) => space.owningOrganizationRid === input.owningOrganizationRid && space.spaceId !== "legacy" && !space.isPublic);
		return found.length === 1 ? json(found[0]) : missing();
	}
	if (method === "POST" && rest === "/batch-single-owned-by-organization") {
		const input = await body();
		const rids = strings(Array.isArray(input) ? input : input.owningOrganizationRids ?? input.organizationRids);
		return json(Object.fromEntries(rids.flatMap((rid) => {
			const found = spaces.filter((space) => space.owningOrganizationRid === rid && space.spaceId !== "legacy" && !space.isPublic);
			return found.length === 1 ? [[rid, found[0]]] : [];
		})));
	}
	if (method === "POST" && rest === "/privileged-space") {
		const input = await body();
		const domain = typeof input === "string" ? input : input.domain ?? input.domainName;
		const found = spaces.find((space) => space.managementOverridesEnabled && space.domains.includes(domain));
		return found ? json(found) : missing();
	}
	const organization = /^\/organization\/([^/]+)\/(register-for-deletion|unregister-for-deletion)$/.exec(rest);
	if (method === "PUT" && organization) {
		const rid = decodeURIComponent(organization[1]);
		for (const space of spaces.filter((space) => space.owningOrganizationRid === rid)) space.registeredForDeletion = organization[2] === "register-for-deletion";
		await save();
		return json({});
	}
	const match = /^\/(id|rid)\/([^/]+)(?:\/(domain|domains|management-overrides-enabled|markings|removeMarkings))?$/.exec(rest);
	if (!match) return undefined;
	const key = decodeURIComponent(match[2]);
	const space = spaces.find((space) => match[1] === "id" ? space.spaceId === key : space.rid === key);
	if (!space) return missing();
	if (method === "GET" && !match[3]) return json(space);
	if (method === "GET" && match[3] === "domain") return json(space.domains[0] ?? null);
	if (method === "GET" && match[3] === "domains") return json(space.domains);
	if (method === "GET" && match[3] === "management-overrides-enabled") return json(space.managementOverridesEnabled);
	if (method === "PUT" && (match[3] === "markings" || match[3] === "removeMarkings")) {
		const input = match[3] === "markings" ? await body() : [];
		space.markings = strings(Array.isArray(input) ? input : input.markings);
		await save();
		return json({});
	}
	return undefined;
};
export default { name: "space", prefix, handle } satisfies Service;
