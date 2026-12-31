import { kvGet } from "../db";
import { listGroups } from "./accounts";
import type { CurrentUser } from "./current-user";
import { byRid, org, type Resource } from "./store";

type StoredMarking = { id: string; categoryId: string; isDeleted: boolean; access: string[] };
type State = { markings?: StoredMarking[] };

export class MarkingAccessError extends Error {
	missing: string[];
	constructor(missing: string[]) {
		super(`missing markings: ${missing.join(", ")}`);
		this.missing = missing;
	}
}

const storedMarkings = async () => (await kvGet<State>("multipass-markings", "state"))?.markings ?? [];

export const markingsOf = (resourceRid: string) => {
	const applied = new Set<string>();
	const seen = new Set<string>();
	for (
		let at: Resource | undefined = byRid(resourceRid);
		at && !seen.has(at.rid);
		at = at.parent ? byRid(at.parent) : undefined
	) {
		seen.add(at.rid);
		for (const id of at.markings ?? []) applied.add(id);
	}
	return [...applied];
};

export const markingsHeldBy = async (principalId: string) => {
	const groups = (await listGroups()).filter((g) => g.members.includes(principalId)).map((g) => g.id);
	const principals = new Set([principalId, ...groups]);
	return (await storedMarkings())
		.filter((m) => !m.isDeleted && m.access.some((id) => principals.has(id)))
		.map((m) => ({ id: m.id, categoryId: m.categoryId }));
};

export const enforcementEnabled = () => {
	const flag = process.env.FOSSANTIR_ENFORCE_MARKINGS?.toLowerCase();
	return flag !== "0" && flag !== "false" && flag !== "off";
};

export const notHeldBy = async (user: Pick<CurrentUser, "id">, required: string[]) => {
	if (!enforcementEnabled() || required.length === 0) return [];
	const orgId = org.rid.split(".").pop();
	const [stored, held] = await Promise.all([storedMarkings(), markingsHeldBy(user.id)]);
	const deleted = new Set(stored.filter((m) => m.isDeleted).map((m) => m.id));
	const granted = new Set(held.map((m) => m.id));
	return required.filter((id) => id !== orgId && !deleted.has(id) && !granted.has(id));
};

export const missingMarkings = (user: Pick<CurrentUser, "id">, resourceRid: string) => notHeldBy(user, markingsOf(resourceRid));

export const assertMarkingAccess = async (user: Pick<CurrentUser, "id">, resourceRid: string) => {
	const missing = await missingMarkings(user, resourceRid);
	if (missing.length > 0) throw new MarkingAccessError(missing);
};
