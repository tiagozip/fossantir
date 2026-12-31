import { gothamHref } from "./paths";

export type SlideRelation = "maps" | "sheets" | "products";

export type RelatedItem = { rid: string; type: string; name: string };

export const relatedItemHref = (item: RelatedItem) => {
	if (item.type === "gaia-map") return `${gothamHref("gaia")}?map=${encodeURIComponent(item.rid)}`;
	if (item.type === "sheet") return `${gothamHref("sheets")}?sheet=${encodeURIComponent(item.rid)}`;
	return `/workspace/compass/view/${encodeURIComponent(item.rid)}?foundry=1`;
};
export type TemplateValue = string | boolean;
export type TemplateCondition = { field: string; equals: TemplateValue };
export type TemplateField = { id: string; label: string; kind: "text" | "multiline" | "choice" | "boolean"; required?: boolean; options?: string[]; default?: TemplateValue; when?: TemplateCondition; source?: string };
export type TemplateSection = { id: string; label: string; when?: TemplateCondition; fields: TemplateField[] };
export type TemplateDefinition = { version: 1; id: string; name: string; style: "plain" | "briefing"; sections: TemplateSection[] };
export type SlideTemplate = { related?: Partial<Record<SlideRelation, RelatedItem[]>>; definition?: TemplateDefinition; values?: Record<string, TemplateValue> };

const sectionList = (template?: SlideTemplate) => Array.isArray(template?.definition?.sections) ? template.definition.sections.filter((section): section is TemplateSection => Boolean(section && typeof section.id === "string" && typeof section.label === "string" && Array.isArray(section.fields))).map((section) => ({ ...section, fields: section.fields.filter((field): field is TemplateField => Boolean(field && typeof field.id === "string" && typeof field.label === "string" && ["text", "multiline", "choice", "boolean"].includes(field.kind) && (field.kind !== "choice" || (Array.isArray(field.options) && field.options.every((option) => typeof option === "string"))))) })) : [];

export const templateValues = (template: SlideTemplate, source: [string, string][] = []): Record<string, TemplateValue> => Object.fromEntries(sectionList(template).flatMap((section) => section.fields.map((field) => {
	const stored = template.values && Object.hasOwn(template.values, field.id) ? template.values[field.id] : undefined;
	const bound = field.source ? source.find(([key]) => key === field.source)?.[1] : undefined;
	const valid = (value: unknown): value is TemplateValue => field.kind === "boolean" ? typeof value === "boolean" : typeof value === "string" && (field.kind !== "choice" || value === "" || (Array.isArray(field.options) && field.options.includes(value)));
	const inherited = field.kind === "boolean" && (bound === "true" || bound === "false") ? bound === "true" : bound;
	const value = valid(stored) ? stored : valid(inherited) ? inherited : valid(field.default) ? field.default : field.kind === "boolean" ? false : "";
	return [field.id, value];
})));

export const templateVisible = (when: TemplateCondition | undefined, values: Record<string, TemplateValue>) => !when || values[when.field] === when.equals;

export const templateSections = (template: SlideTemplate, source: [string, string][] = []) => {
	const values = templateValues(template, source);
	const visibleSections = sectionList(template).filter((section) => templateVisible(section.when, values));
	const visibleFieldIds = new Set(visibleSections.flatMap((section) => section.fields).map((field) => field.id));
	let changed = true;
	while (changed) {
		changed = false;
		for (const section of visibleSections) {
			if (section.when && !visibleFieldIds.has(section.when.field)) {
				for (const field of section.fields) {
					if (visibleFieldIds.delete(field.id)) changed = true;
				}
				continue;
			}
			for (const field of section.fields) {
				if (!visibleFieldIds.has(field.id)) continue;
				if (!templateVisible(field.when, values) || (field.when && !visibleFieldIds.has(field.when.field))) {
					visibleFieldIds.delete(field.id);
					changed = true;
				}
			}
		}
	}
	return visibleSections.filter((section) => !section.when || visibleFieldIds.has(section.when.field)).map((section) => ({ ...section, fields: section.fields.filter((field) => visibleFieldIds.has(field.id)) }));
};

export const templateComplete = (template: SlideTemplate, source: [string, string][] = []) => {
	const sections = templateSections(template, source);
	const values = templateValues(template, source);
	return sections.length > 0 && sections.every((section) => section.fields.every((field) => !field.required || (field.kind === "boolean" ? values[field.id] === true : String(values[field.id] ?? "").trim().length > 0)));
};

export const parseTemplateDefinition = (raw: string): TemplateDefinition => {
	const value = JSON.parse(raw);
	if (!value || value.version !== 1 || typeof value.id !== "string" || !value.id.trim() || typeof value.name !== "string" || !value.name.trim() || !["plain", "briefing"].includes(value.style) || !Array.isArray(value.sections) || !value.sections.length || value.sections.length > 50) throw new Error("Template needs version 1, id, name, plain/briefing style and 1–50 sections.");
	const fields = new Map<string, { field: TemplateField; section: TemplateSection }>();
	const sections = new Set<string>();
	for (const section of value.sections) {
		if (!section || typeof section.id !== "string" || !section.id || sections.has(section.id) || typeof section.label !== "string" || !Array.isArray(section.fields) || !section.fields.length || section.fields.length > 100) throw new Error("Sections need unique ids, labels and 1–100 fields.");
		sections.add(section.id);
		for (const field of section.fields) {
			if (!field || typeof field.id !== "string" || !field.id || fields.has(field.id) || typeof field.label !== "string" || !["text", "multiline", "choice", "boolean"].includes(field.kind)) throw new Error("Fields need unique ids, labels and a supported kind.");
			if (field.required !== undefined && typeof field.required !== "boolean") throw new Error("Required must be boolean.");
			if (field.source !== undefined && typeof field.source !== "string") throw new Error("Source must name an object property.");
			if (field.kind === "choice" && (!Array.isArray(field.options) || !field.options.length || field.options.some((option: unknown) => typeof option !== "string" || !option) || new Set(field.options).size !== field.options.length)) throw new Error("Choice fields need distinct nonempty options.");
			if (field.default !== undefined && (typeof field.default !== (field.kind === "boolean" ? "boolean" : "string") || (field.kind === "choice" && !field.options.includes(field.default)))) throw new Error("Default must match the field kind and options.");
			fields.set(field.id, { field, section });
		}
	}
	for (const entry of value.sections.flatMap((section: TemplateSection) => [section, ...section.fields])) {
		if (!entry.when) continue;
		const dependency = fields.get(entry.when.field)?.field;
		if (!dependency || ("kind" in entry && entry.when.field === entry.id) || (!("kind" in entry) && entry.fields.some((field) => field.id === entry.when?.field)) || typeof entry.when.equals !== (dependency.kind === "boolean" ? "boolean" : "string") || (dependency.kind === "choice" && !dependency.options?.includes(entry.when.equals))) throw new Error("Conditions must reference an external field and a matching value.");
	}
	const dependents = new Map<string, string[]>();
	const pending = new Map<string, number>();
	const ready: string[] = [];
	for (const { field, section } of fields.values()) {
		const dependencies = new Set([field.when?.field, section.when?.field]);
		dependencies.delete(undefined);
		pending.set(field.id, dependencies.size);
		if (!dependencies.size) ready.push(field.id);
		for (const dependency of dependencies) {
			if (dependency === undefined) continue;
			const entries = dependents.get(dependency) ?? [];
			entries.push(field.id);
			dependents.set(dependency, entries);
		}
	}
	for (let i = 0; i < ready.length; i++) {
		for (const id of dependents.get(ready[i]) ?? []) {
			const count = (pending.get(id) ?? 0) - 1;
			pending.set(id, count);
			if (!count) ready.push(id);
		}
	}
	if (ready.length !== fields.size) throw new Error("Conditions must not form a cycle.");
	return value;
};

export const civilianTemplate = (): TemplateDefinition => ({ version: 1, id: "civilian-briefing", name: "Community briefing", style: "briefing", sections: [
	{ id: "overview", label: "Overview", fields: [{ id: "summary", label: "Summary", kind: "multiline", required: true }, { id: "includeActions", label: "Include follow-up actions", kind: "boolean" }] },
	{ id: "actions", label: "Follow-up", when: { field: "includeActions", equals: true }, fields: [{ id: "owner", label: "Coordinator", kind: "text", required: true }, { id: "priority", label: "Priority", kind: "choice", options: ["Routine", "Urgent"], default: "Routine" }, { id: "notes", label: "Urgent action details", kind: "multiline", required: true, when: { field: "priority", equals: "Urgent" } }] },
] });

export const relationLabels: Record<SlideRelation, { label: string; action: string; type?: string }> = {
	maps: { label: "Related maps", action: "Add related map", type: "gaia-map" },
	sheets: { label: "Related sheets", action: "Add related sheet", type: "sheet" },
	products: { label: "Additional products", action: "Add product" },
};

export const addRelatedItem = (template: SlideTemplate | undefined, relation: SlideRelation, item: RelatedItem): SlideTemplate => {
	const current = template?.related?.[relation] ?? [];
	if (current.some((entry) => entry.rid === item.rid)) return template ?? {};
	const { rid, type, name } = item;
	return { ...template, related: { ...template?.related, [relation]: [...current, { rid, type, name }] } };
};

export const removeRelatedItem = (template: SlideTemplate | undefined, relation: SlideRelation, rid: string): SlideTemplate => ({
	...template,
	related: { ...template?.related, [relation]: (template?.related?.[relation] ?? []).filter((entry) => entry.rid !== rid) },
});
