import { expect, test } from "bun:test";
import { civilianTemplate, parseTemplateDefinition, templateComplete, templateSections, templateValues, addRelatedItem } from "../../web/gotham/slides-template";
import type { SlideTemplate } from "../../web/gotham/slides-template";
import { slidesPptx } from "../lib/gotham-slides-export";
import { inflateRawSync } from "node:zlib";

test("conditional templates retain hidden answers and compute visible completion", () => {
	const definition = civilianTemplate();
	const values: Record<string, string | boolean> = { summary: "Library reopening" };
	const template: SlideTemplate = { definition, values };
	expect(parseTemplateDefinition(JSON.stringify(definition))).toEqual(definition);
	expect(templateSections(template).map((section) => section.id)).toEqual(["overview"]);
	expect(templateComplete(template)).toBe(true);
	values.includeActions = true;
	expect(templateComplete(template)).toBe(false);
	values.owner = "Community team";
	expect(templateComplete(template)).toBe(true);
	values.priority = "Urgent";
	expect(templateComplete(template)).toBe(false);
	values.notes = "Confirm accessibility";
	expect(templateComplete(template)).toBe(true);
	values.includeActions = false;
	expect(templateSections(template)).toHaveLength(1);
	expect(values.notes).toBe("Confirm accessibility");
	expect(addRelatedItem(template, "maps", { rid: "map", type: "gaia-map", name: "Library" }).definition).toEqual(definition);
});

test("field defaults and object property bindings are resolved without overwriting explicit answers", () => {
	const definition = civilianTemplate();
	definition.sections[0].fields[0].source = "Description";
	const template: SlideTemplate = { definition };
	expect(templateValues(template, [["Description", "Current object description"]]).summary).toBe("Current object description");
	template.values = { summary: "" };
	expect(templateValues(template, [["Description", "Current object description"]]).summary).toBe("");
	expect(templateValues(template).priority).toBe("Routine");
	expect(templateValues(template).includeActions).toBe(false);
	definition.sections[0].fields[1].source = "Enabled";
	expect(templateValues({ definition }, [["Enabled", "true"]]).includeActions).toBe(true);
	definition.sections[1].fields[1].source = "Priority";
	expect(templateValues({ definition }, [["Priority", "Invalid option"]]).priority).toBe("Routine");
	expect(templateValues({ definition, values: { priority: true } }).priority).toBe("Routine");
});

test("template schema rejects duplicate ids, unknown dependencies and invalid choices", () => {
	const check = (mutate: (definition: ReturnType<typeof civilianTemplate>) => void) => {
		const definition = civilianTemplate();
		mutate(definition);
		expect(() => parseTemplateDefinition(JSON.stringify(definition))).toThrow();
	};
	check((definition) => { definition.version = 2 as 1; });
	check((definition) => { definition.sections[1].fields[0].id = "summary"; });
	check((definition) => { definition.sections[1].when = { field: "missing", equals: true }; });
	check((definition) => { definition.sections[1].fields[1].default = "Unknown"; });
	check((definition) => { definition.sections[1].fields[1].options = ["Routine", "Routine"]; });
	check((definition) => { definition.sections[0].fields[0].when = { field: "summary", equals: "loop" }; });
	check((definition) => {
		definition.sections[0].fields[0].when = { field: "includeActions", equals: true };
		definition.sections[0].fields[1].when = { field: "summary", equals: "loop" };
	});
	check((definition) => { definition.sections[0].fields = []; });
	check((definition) => { definition.sections[1].when = { field: "owner", equals: "self-section" }; });
	check((definition) => {
		definition.sections[0].when = { field: "owner", equals: "Ops" };
	});
	check((definition) => {
		definition.sections[0].fields[0].when = { field: "owner", equals: "Ops" };
		definition.sections[1].fields[0].when = { field: "priority", equals: "Routine" };
		definition.sections[1].when = { field: "summary", equals: "loop" };
	});
});

test("transitive conditional fields and sections hide when their parent dependency is hidden", () => {
	const definition = civilianTemplate();
	definition.sections[0].fields.push({ id: "tier", label: "Tier", kind: "choice", options: ["Alpha", "Beta"], when: { field: "includeActions", equals: true } }, { id: "subtier", label: "Subtier", kind: "text", required: true, when: { field: "tier", equals: "Beta" } });
	definition.sections.push({ id: "deep", label: "Deep section", when: { field: "owner", equals: "Ops" }, fields: [{ id: "detail", label: "Detail", kind: "text", required: true }] });
	const template: SlideTemplate = { definition, values: { summary: "Ready", includeActions: false, tier: "Beta", owner: "Ops" } };
	expect(templateSections(template).map((section) => section.id)).toEqual(["overview"]);
	expect(templateSections(template)[0].fields.map((field) => field.id)).toEqual(["summary", "includeActions"]);
	expect(templateComplete(template)).toBe(true);
	template.values = { summary: "Ready", includeActions: true, owner: "Ops", tier: "Beta" };
	expect(templateSections(template).map((section) => section.id)).toEqual(["overview", "actions", "deep"]);
	expect(templateSections(template)[0].fields.map((field) => field.id)).toEqual(["summary", "includeActions", "tier", "subtier"]);
	expect(templateComplete(template)).toBe(false);
	expect(templateComplete({ definition: {} as ReturnType<typeof civilianTemplate> })).toBe(false);
	expect(templateSections({ definition: { ...civilianTemplate(), sections: [{ id: "bad", label: "Bad", fields: [{ id: "choice", label: "Choice", kind: "choice" }] }] } })[0].fields).toEqual([]);
});

test("template exports include visible resolved answers and omit hidden fields", () => {
	const bytes = slidesPptx("Community", [{ title: "Library", body: "Overview", template: { definition: civilianTemplate(), values: { summary: "REOPENING_MARKER", includeActions: false, owner: "HIDDEN_MARKER" } } }]);
	let offset = 0;
	let xml = "";
	while (bytes.readUInt32LE(offset) === 0x04034b50) {
		const compression = bytes.readUInt16LE(offset + 8);
		const size = bytes.readUInt32LE(offset + 18);
		const length = bytes.readUInt16LE(offset + 26);
		const name = bytes.subarray(offset + 30, offset + 30 + length).toString();
		const start = offset + 30 + length + bytes.readUInt16LE(offset + 28);
		const data = bytes.subarray(start, start + size);
		if (name === "ppt/slides/slide1.xml") xml = (compression === 8 ? inflateRawSync(data) : data).toString();
		offset = start + size;
	}
	expect(xml).toContain("REOPENING_MARKER");
	expect(xml).not.toContain("HIDDEN_MARKER");
});
