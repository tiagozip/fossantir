import { assertAccess, authorize } from "../lib/access";
import { putCredential, readCredential } from "../lib/credentials";
import { currentUser } from "../lib/current-user";
import { persistentMap } from "../lib/persistent-state";
import { type Ctx, json, type Service } from "../router";

const prefix = "/resource-policy-manager/api/cloud-identity";
type Identity = { rid: string; enrollmentRid: string; cloudProvider: Record<string, unknown>; permissions: Record<string, unknown>; createdAt: string };
const { map: identities, save } = await persistentMap<string, Identity>("resource-policy-manager", "cloud-identities");
const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);
const invalid = () => json({ errorCode: "INVALID_ARGUMENT", errorName: "Default:InvalidArgument" }, 400);
const notFound = () => json({ errorCode: "NOT_FOUND", errorName: "CloudIdentity:IdentityNotFound" }, 404);
const ridsOf = (input: unknown): string[] | undefined => {
	const fields = isRecord(input) ? input : undefined;
	const values = Array.isArray(input) ? input : fields?.identityRids ?? fields?.cloudIdentityRids ?? fields?.rids;
	return Array.isArray(values) && values.every((value) => typeof value === "string") ? values : undefined;
};

export default {
	name: "cloud-identity",
	prefix,
	async handle(ctx: Ctx) {
		const path = ctx.path.slice(prefix.length);
		const canRead = async (identity: Identity) =>
			(await authorize(identity.enrollmentRid)).allowed;
		if (!currentUser().isAdmin) return json({ errorCode: "PERMISSION_DENIED", errorName: "Default:PermissionDenied" }, 403);
		if (path === "/create" && ctx.method === "POST") {
			const input = await ctx.body();
			if (!input || typeof input.enrollmentRid !== "string" || !input.enrollmentRid.trim() || !isRecord(input.cloudProvider) || typeof input.cloudProvider.type !== "string" || (input.permissions !== undefined && !isRecord(input.permissions)) || (input.credentials !== undefined && !isRecord(input.credentials))) return invalid();
			await assertAccess(input.enrollmentRid);
			const rid = `ri.resource-policy-manager.main.cloud-identity.${crypto.randomUUID()}`;
			const identity: Identity = {
				rid, enrollmentRid: input.enrollmentRid, cloudProvider: input.cloudProvider,
				permissions: input.permissions ?? {}, createdAt: new Date().toISOString(),
			};
			if (input.credentials && typeof input.credentials === "object") await putCredential("cloud-identity", rid, input.credentials);
			identities.set(rid, identity);
			await save();
			return json(rid);
		}
		const match = /^\/([^/]+)$/.exec(path);
		if (match && ctx.method === "GET") {
			const identity = identities.get(decodeURIComponent(match[1]));
			return identity && (await canRead(identity)) ? json(identity) : notFound();
		}
		if (path === "/get" && ctx.method === "POST") {
			const rids = ridsOf(await ctx.body());
			if (!rids) return invalid();
			const results = await Promise.all([...new Set(rids)].map(async (rid) => {
				const identity = identities.get(rid);
				return identity && (await canRead(identity)) ? [[rid, identity]] : [];
			}));
			return json(Object.fromEntries(results.flat()));
		}
		if (path === "/credentials" && ctx.method === "POST") {
			const rids = ridsOf(await ctx.body());
			if (!rids) return invalid();
			const credentials = await Promise.all([...new Set(rids)].filter((rid) => identities.has(rid)).map(async (rid) => {
				const identity = identities.get(rid);
				if (!identity || !(await canRead(identity))) return [rid, undefined] as const;
				const credential = await readCredential<Record<string, unknown>>("cloud-identity", rid);
				return [rid, credential] as const;
			}));
			return json(Object.fromEntries(credentials.filter(([, credential]) => credential !== undefined)), { headers: { "cache-control": "no-store" } });
		}
		if (path === "/update-permissions" && ctx.method === "POST") {
			const input = await ctx.body();
			if (!isRecord(input) || typeof input.identityRid !== "string" || !isRecord(input.permissions)) return invalid();
			const identity = identities.get(input.identityRid);
			if (!identity || !(await canRead(identity))) return notFound();
			const updated = { ...identity, permissions: input.permissions };
			identities.set(identity.rid, updated);
			await save();
			return json(updated);
		}
		return undefined;
	},
} satisfies Service;
