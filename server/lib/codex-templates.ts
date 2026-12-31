import type { Node } from "./codex-compute";

const templateNamespaces = new Set([
	"com.palantir.codex.template",
	"com.palantir.codex.template.v2",
	"com.palantir.codex.templatization",
]);
const corePropertyNamespaces = new Set([
	"com.palantir.codex.core",
	"com.palantir.codex.core.v2",
]);

const idOf = (node: Node) => node.identifier?.id ?? "";
const namespaceOf = (node: Node) => node.identifier?.namespace ?? "";

export const isTemplateNode = (node: Node) =>
	templateNamespaces.has(namespaceOf(node));

const mapTree = (node: Node, visit: (node: Node) => Node): Node => {
	const mapped = visit(node);
	if (!mapped.children) return mapped;
	return {
		...mapped,
		children: mapped.children.map((child) => mapTree(child, visit)),
	};
};

export class TemplateCompileError extends Error {}

export const compileTemplateNode = (root: Node, objectLocator: unknown) =>
	mapTree(root, (node) => {
		if (!isTemplateNode(node)) return node;
		const id = idOf(node);
		const config = node.parameterizedConfig ?? {};
		if (id === "property-type")
			return {
				children: [],
				identifier: {
					id: "time-dependent-property",
					namespace: "com.palantir.codex.core.v2",
				},
				parameterizedConfig: {
					objectLocator,
					propertyTypeRid: config.propertyTypeRid,
				},
			};
		throw new TemplateCompileError(
			`template node ${namespaceOf(node)}/${id} cannot be resolved without ontology series data`,
		);
	});

const rootObjectTypeRidOf = (parameterizeFrom: any): string | undefined =>
	parameterizeFrom?.objectTypeRid ??
	parameterizeFrom?.locator?.objectTypeRid ??
	parameterizeFrom?.objectLocator?.objectTypeRid;

export const templatizeNode = (
	root: Node,
	parameterizeFrom: unknown,
	options: { type?: string } | undefined,
) => {
	const rootObjectTypeRid = rootObjectTypeRidOf(parameterizeFrom);
	return mapTree(root, (node) => {
		if (
			!corePropertyNamespaces.has(namespaceOf(node)) ||
			idOf(node) !== "time-dependent-property"
		)
			return node;
		const propertyTypeRid = node.parameterizedConfig?.propertyTypeRid;
		if (typeof propertyTypeRid !== "string") return node;
		if (options?.type === "templateToSensorObject" && rootObjectTypeRid)
			return {
				children: [],
				identifier: {
					id: "root-object-property",
					namespace: "com.palantir.codex.template",
				},
				parameterizedConfig: { rootObjectTypeRid, propertyTypeRid },
			};
		return {
			children: [],
			identifier: {
				id: "property-type",
				namespace: "com.palantir.codex.template",
			},
			parameterizedConfig: { propertyTypeRid },
		};
	});
};
