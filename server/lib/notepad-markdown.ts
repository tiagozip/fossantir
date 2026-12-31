type Element = { type: unknown; props?: Record<string, unknown> & { children?: unknown } };
type SlateNode = { type?: string; text?: string; children?: SlateNode[]; [key: string]: unknown };

const blockTypes: Record<string, string> = {
	p: "paragraph",
	h1: "heading-one",
	h2: "heading-two",
	h3: "heading-three",
	h4: "heading-three",
	h5: "heading-three",
	h6: "heading-three",
	blockquote: "block-quote",
	pre: "code-block",
};
const markTypes: Record<string, string> = { strong: "bold", em: "italic", del: "strikethrough", code: "code" };

const childrenOf = (element: Element) => {
	const children = element.props?.children;
	return (Array.isArray(children) ? children : [children]).filter((child) => child !== undefined && child !== null) as (string | Element)[];
};

const inlinesOf = (children: (string | Element)[], marks: Record<string, boolean> = {}): SlateNode[] => {
	const nodes = children.flatMap((child): SlateNode[] => {
		if (typeof child === "string") return [{ text: child, ...marks }];
		const mark = markTypes[String(child.type)];
		if (mark) return inlinesOf(childrenOf(child), { ...marks, [mark]: true });
		if (child.type === "a") return [{ type: "hyperlink", url: String(child.props?.href ?? ""), children: inlinesOf(childrenOf(child), marks) }];
		if (child.type === "img") return [{ type: "hyperlink", url: String(child.props?.src ?? ""), children: [{ text: String(child.props?.alt || child.props?.src), ...marks }] }];
		if (child.type === "br") return [{ text: "\n", ...marks }];
		return inlinesOf(childrenOf(child), marks);
	});
	return nodes.reduce<SlateNode[]>((merged, node) => {
		const last = merged.at(-1);
		const { text, ...format } = node;
		const { text: lastText, ...lastFormat } = last ?? {};
		if (typeof text === "string" && typeof lastText === "string" && Bun.deepEquals(format, lastFormat)) merged[merged.length - 1] = { ...last, text: lastText + text };
		else merged.push(node);
		return merged;
	}, []);
};

const filled = (nodes: SlateNode[]) => (nodes.length ? nodes : [{ text: "" }]);
const isList = (child: string | Element) => typeof child !== "string" && (child.type === "ul" || child.type === "ol");

const listItems = (list: Element, nestLevel: number): SlateNode[] =>
	childrenOf(list).flatMap((item) => {
		if (typeof item === "string") return [];
		const children = childrenOf(item);
		const { checked } = item.props ?? {};
		return [
			{
				type: "flat-list-item",
				nestLevel,
				...(typeof checked === "boolean" ? { checked } : {}),
				children: filled(inlinesOf(children.filter((child) => !isList(child)))),
			},
			...children.filter(isList).flatMap((child) => listItems(child as Element, nestLevel + 1)),
		];
	});

const rowsOf = (element: Element): Element[] =>
	childrenOf(element).flatMap((child) => (typeof child === "string" ? [] : child.type === "tr" ? [child] : rowsOf(child)));

const blocksOf = (element: string | Element): SlateNode[] => {
	if (typeof element === "string") return element.trim() ? [{ type: "paragraph", children: [{ text: element }] }] : [];
	const type = String(element.type);
	const children = childrenOf(element);
	if (type === "ul" || type === "ol") {
		const items = listItems(element, 0);
		const listType = type === "ol" ? "NUMBERED" : items.some((item) => "checked" in item) ? "CHECKED" : "BULLETED";
		return [{ type: "flat-list", listType, children: items }];
	}
	if (type === "table")
		return [
			{
				type: "table",
				config: {},
				children: rowsOf(element).map((row) => ({
					type: "table-row",
					config: {},
					children: childrenOf(row).map((cell) => ({
						type: "table-cell",
						config: {},
						children: [{ type: "paragraph", children: filled(typeof cell === "string" ? [{ text: cell }] : inlinesOf(childrenOf(cell), cell.type === "th" ? { bold: true } : {})) }],
					})),
				})),
			},
		];
	if (type === "hr")
		return [
			{
				type: "custom-section",
				sectionTypeId: "rich-text-editor.section.v1.horizontal-thematic-break-custom-section-plugin",
				sectionConfig: { version: 0, config: {} },
				children: [{ text: "" }],
			},
		];
	if (type === "blockquote" && children.some((child) => typeof child !== "string" && child.type !== "p")) return children.flatMap(blocksOf);
	if (type === "blockquote")
		return children.flatMap((child) => (typeof child === "string" ? [] : [{ type: "block-quote", children: filled(inlinesOf(childrenOf(child))) }]));
	if (type === "pre") return [{ type: "code-block", children: [{ text: children.filter((child) => typeof child === "string").join("").replace(/\n$/, "") }] }];
	const block = blockTypes[type];
	return block ? [{ type: block, children: filled(inlinesOf(children)) }] : children.flatMap(blocksOf);
};

export const markdownToSlate = (markdown?: string) => {
	const tree = Bun.markdown.react(markdown ?? "", { tables: true, tasklists: true, strikethrough: true }) as unknown as Element;
	const blocks = blocksOf(tree);
	return JSON.stringify(blocks.length ? blocks : [{ type: "paragraph", children: [{ text: "" }] }]);
};
