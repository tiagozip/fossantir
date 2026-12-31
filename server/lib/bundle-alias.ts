export type BundleAlias = {
	from: string;
	replace?: [string, string];
	replaces?: [string, string][];
	append?: string;
	force?: boolean;
};

export const rewriteAlias = (
	source: string,
	alias: BundleAlias,
	appended: string,
) => {
	if (!alias.replace && !alias.replaces) return source;
	let out = source;
	if (alias.replace) out = out.replaceAll(alias.replace[0], alias.replace[1]);
	for (const [from, to] of alias.replaces ?? []) out = out.replaceAll(from, to);
	return appended ? `${out}\n${appended}` : out;
};
