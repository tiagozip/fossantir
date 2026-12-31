import { filesAt, resolve } from "./code-repo";
import { compileSpark } from "./spark-sql-compat";

export const sqlSourcesFor = (repoRid: string, branch: string, targets: string[]) => {
	const commit = resolve(repoRid, branch) ?? resolve(repoRid, "HEAD") ?? "HEAD";
	const tree = filesAt(repoRid, commit);
	return [...tree].flatMap(([path, source]) => {
		if (!path.endsWith(".sql")) return [];
		let statement: ReturnType<typeof compileSpark>;
		try {
			statement = compileSpark(source);
		} catch {
			return [];
		}
		return statement.kind === "write" && targets.includes(statement.target)
			? [{ repoRid, commit, path, statement }]
			: [];
	});
};
