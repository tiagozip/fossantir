import { expect, test } from "bun:test";
import { chromium } from "playwright";
import type { DossierBlock } from "../lib/gotham-dossier";

const evidence = "https://example.com/evidence";

const cases = [
	{
		name: "table surrounded by inline text at root",
		initial: [{ type: "p", spans: [] }],
		target: "",
		html: '<div><span>Before</span><table><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table><span>After</span></div>',
		expected: [{ type: "p", spans: [{ text: "Before\nA\tB\nC\tD\nAfter" }] }],
	},
	{
		name: "table surrounded by inline text in a list item",
		initial: [{ type: "ul", spans: [] }, { type: "ul", spans: [{ text: "Next item" }] }],
		target: "li:first-child",
		html: '<span>Left</span><table><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></table><span>Right</span>',
		expected: [{ type: "ul", spans: [{ text: "Left\nA\tB\nC\tD\nRight" }] }, { type: "ul", spans: [{ text: "Next item" }] }],
	},
	{
		name: "block children and inline spans in cells",
		initial: [{ type: "p", spans: [] }],
		target: "",
		html: '<table><tr><td><p><span>Alpha</span><span>Beta</span></p><p>Gamma</p><ul><li>One</li><li>Two</li></ul><div>Up</div><div>Down</div></td><td>Other</td></tr></table>',
		expected: [{ type: "p", spans: [{ text: "AlphaBeta\nGamma\nOne\nTwo\nUp\nDown\tOther" }] }],
	},
	{
		name: "hard breaks across inline mark and link boundaries in cells",
		initial: [{ type: "p", spans: [] }],
		target: "",
		html: `<table><tr><td><b>A<br></b>B</td><td><a href="${evidence}"><i>Record</i><br></a>After</td></tr></table>`,
		expected: [{ type: "p", spans: [{ text: "A\n", bold: true }, { text: "B\t" }, { text: "Record", italic: true, href: evidence }, { text: "\n", href: evidence }, { text: "After" }] }],
	},
	{
		name: "blank blocks between text blocks in cells",
		initial: [{ type: "p", spans: [] }],
		target: "",
		html: '<table><tr><td><div>A</div><div><br></div><div><br></div><div>B</div></td><td><div><br></div></td></tr></table>',
		expected: [{ type: "p", spans: [{ text: "A\n\n\nB\t" }] }],
	},
	{
		name: "section and description list blocks in cells",
		initial: [{ type: "p", spans: [] }],
		target: "",
		html: '<table><tr><td><section>A</section><section>B</section><dl><dt>Term</dt><dd>Definition</dd></dl><dl><dt>Other</dt><dd>Value</dd></dl></td></tr></table>',
		expected: [{ type: "p", spans: [{ text: "A\nB\nTerm\nDefinition\nOther\nValue" }] }],
	},
	{
		name: "indented blocks and ordinary inline spaces in cells",
		initial: [{ type: "p", spans: [] }],
		target: "",
		html: `<table><tr><td>
			<div><b>A</b> <i>B</i></div>
			<div>C <u>D</u> E</div>
		</td><td>End</td></tr></table>`,
		expected: [{ type: "p", spans: [{ text: "A", bold: true }, { text: " " }, { text: "B", italic: true }, { text: "\nC " }, { text: "D", underline: true }, { text: " E\tEnd" }] }],
	},
	{
		name: "caption with marks and a safe link",
		initial: [{ type: "p", spans: [] }],
		target: "",
		html: `<table><caption><a href="${evidence}"><i>Record</i></a></caption><thead><tr><th>Name</th><th>Status</th></tr></thead><tbody><tr><td>A</td><td>Open</td></tr></tbody></table>`,
		expected: [{ type: "p", spans: [{ text: "Record", italic: true, href: evidence }, { text: "\nName\tStatus\nA\tOpen" }] }],
	},
	{
		name: "bare root text and adjacent tables",
		initial: [{ type: "p", spans: [] }],
		target: "",
		html: 'Before<table><tr><td>A</td></tr></table><table><tr><td>B</td></tr></table>After',
		expected: [{ type: "p", spans: [{ text: "Before" }] }, { type: "p", spans: [{ text: "A\nB" }] }, { type: "p", spans: [{ text: "After" }] }],
	},
	{
		name: "nested table between cell text",
		initial: [{ type: "p", spans: [] }],
		target: "",
		html: '<table><tr><td>Before<table><caption>Inner</caption><tr><td>A</td><td>B</td></tr></table>After</td><td>End</td></tr></table>',
		expected: [{ type: "p", spans: [{ text: "Before\nInner\nA\tB\nAfter\tEnd" }] }],
	},
	{
		name: "editor root",
		initial: [{ type: "p", spans: [] }],
		target: "",
		html: `<table><thead><tr><th><b>Name</b></th><th>Status</th></tr></thead><tbody><tr><td><a href="${evidence}"><i>Record</i></a></td><td>Open</td></tr></tbody><tfoot><tr><td><a href="javascript:alert(1)">Unsafe</a></td><td>End</td></tr></tfoot></table>`,
		expected: [{ type: "p", spans: [{ text: "Name", bold: true }, { text: "\tStatus\n" }, { text: "Record", italic: true, href: evidence }, { text: "\tOpen\nUnsafe\tEnd" }] }],
	},
	{
		name: "list item",
		initial: [{ type: "ul", spans: [] }, { type: "ul", spans: [{ text: "Next item" }] }],
		target: "li:first-child",
		html: '<table><tr><td><u>First</u></td><td>Second</td></tr><tr><td>Third</td><td>Fourth</td></tr></table>',
		expected: [{ type: "ul", spans: [{ text: "First", underline: true }, { text: "\tSecond\nThird\tFourth" }] }, { type: "ul", spans: [{ text: "Next item" }] }],
	},
	{
		name: "empty cells and nested tables",
		initial: [{ type: "p", spans: [] }],
		target: "",
		html: '<div><table><tbody><tr><td></td><td><table><tr><td>Inside</td><td></td></tr><tr><td></td><td>Again</td></tr></table></td><td></td></tr><tr><td></td><td></td><td></td></tr><tr><td></td><td>Last</td><td></td></tr></tbody></table></div>',
		expected: [{ type: "p", spans: [{ text: "\tInside\t\n\tAgain\t\n\t\t\n\tLast\t" }] }],
	},
] satisfies { name: string; initial: DossierBlock[]; target: string; html: string; expected: DossierBlock[] }[];

test.each(cases)("native table paste preserves data from $name across save and reload", async ({ initial, target, html, expected }) => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	if (!build.success) throw new Error(build.logs.map(String).join("\n"));
	const script = await build.outputs[0]?.text();
	const dossier = { id: "report", title: "Paste check", content: initial };
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const path = new URL(request.url).pathname;
			if (path === "/app.js") return new Response(script, { headers: { "content-type": "application/javascript" } });
			if (path === "/gotham/api/v1/dossiers/report") {
				if (request.method === "PUT") Object.assign(dossier, await request.json());
				return Response.json(dossier);
			}
			if (path.startsWith("/api/") || path.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<html><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});
	let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
	try {
		browser = await chromium.launch();
		const page = await browser.newPage({ permissions: ["clipboard-read", "clipboard-write"] });
		await page.goto(`http://localhost:${server.port}/workspace/dossier?dossier=report`, { waitUntil: "domcontentloaded" });
		const editor = page.getByLabel("Dossier text");
		await editor.locator(target || "p").waitFor();
		await editor.evaluate(async (root, { target, html }) => {
			await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }) })]);
			root.focus();
			const destination = target ? root.querySelector(target) : root;
			if (!destination) throw new Error(`Missing paste target: ${target}`);
			const range = document.createRange();
			range.selectNodeContents(destination);
			const selection = getSelection();
			selection?.removeAllRanges();
			selection?.addRange(range);
		}, { target, html });
		const pressAndSave = (key: string) => Promise.all([
			page.waitForResponse((response) => response.url().endsWith("/dossiers/report") && response.request().method() === "PUT" && response.ok()),
			page.keyboard.press(key),
		]);
		const table = editor.locator(target ? `${target} table` : "table").first();
		await pressAndSave("Control+v");
		expect(await table.count()).toBe(1);
		expect(dossier.content).toEqual(expected);

		await pressAndSave("Control+z");
		expect(await table.count()).toBe(0);
		expect(dossier.content).toEqual(initial);
		await pressAndSave("Control+Shift+z");
		expect(await table.count()).toBe(1);
		expect(dossier.content).toEqual(expected);

		await page.reload({ waitUntil: "domcontentloaded" });
		const blocks = target ? editor.locator("ul > li") : editor.locator("p");
		await blocks.first().waitFor();
		expect(await blocks.allTextContents()).toEqual(expected.map((block: DossierBlock) => block.spans.map((span) => "text" in span ? span.text : span.label).join("")));
		if (html.includes(evidence)) expect(await editor.locator(`a[href="${evidence}"] > i`).textContent()).toBe("Record");
	} finally {
		await browser?.close();
		await server.stop(true);
	}
});
