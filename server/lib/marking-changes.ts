import { authorize, organizationsOf } from "./access";
import { permissionDenied } from "./conjure";
import { currentUser } from "./current-user";
import { notHeldBy } from "./markings-enforce";
import type { Resource } from "./store";

export const APPLY_MARKINGS = "compass:apply-markings";

export const markingIdsOf = (...inputs: unknown[]) => [
	...new Set(inputs.flatMap((input) => (Array.isArray(input) ? input : [])).filter((id): id is string => typeof id === "string")),
];

export const patchMarkings = (current: string[], ...patches: unknown[]) => {
	const next = new Set(current);
	for (const patch of patches.flatMap((list) => (Array.isArray(list) ? list : []))) {
		if (typeof patch?.markingId !== "string") continue;
		if (patch.patchOperation === "REMOVE") next.delete(patch.markingId);
		else next.add(patch.markingId);
	}
	return [...next];
};

export const unusableMarkings = async (ids: string[]) => {
	const user = currentUser();
	if (user.isAdmin || !ids.length) return [];
	const organizations = new Set(organizationsOf(user.id).map((rid) => rid.split(".").pop()));
	return (await notHeldBy(user, ids)).filter((id) => !organizations.has(id));
};

export const refuseMarkingUse = async (ids: string[]) => {
	const unusable = await unusableMarkings(ids);
	return unusable.length ? permissionDenied("Compass:NotAuthorizedToUseMarkings", { markingIds: unusable }) : undefined;
};

export const refuseMarkingChange = async (resource: Resource, next: string[]) => {
	const current = resource.markings ?? [];
	const added = next.filter((id) => !current.includes(id));
	const removed = current.filter((id) => !next.includes(id));
	if (!added.length && !removed.length) return undefined;
	if (!(await authorize(resource.rid, APPLY_MARKINGS)).allowed)
		return permissionDenied(removed.length ? "Compass:NotAuthorizedToDeclassify" : "Compass:NotAuthorizedToUseMarkings", {
			markingIds: removed.length ? removed : added,
		});
	return refuseMarkingUse(added);
};
