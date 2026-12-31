export const hitExcerpt = (body: string, term: string, lead = 30) => {
	const needle = term.trim().toLowerCase();
	if (!needle) return undefined;
	const flat = body.replace(/\s+/g, " ").trim();
	const at = flat.toLowerCase().indexOf(needle);
	if (at < 0) return undefined;
	if (at <= lead) return flat;
	const space = flat.lastIndexOf(" ", at - lead);
	const start = space < 0 ? at - lead : space + 1;
	return `…${flat.slice(start)}`;
};
