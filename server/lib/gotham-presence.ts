export const pruneLeases = <T>(members: Map<string, T>, expired: (member: T) => boolean) => {
	let removed = 0;
	for (const [id, member] of members) {
		if (!expired(member)) continue;
		members.delete(id);
		removed++;
	}
	return removed;
};
