import { expect, test } from "bun:test";
import { inflateRawSync } from "node:zlib";
import { exportSize, MAX_EXPORT_SLIDES, MAX_EXPORT_TEXT, slidesPdf, slidesPptx } from "../lib/gotham-slides-export";
import { chromium } from "playwright";
import { capToken } from "../../scripts/cap-token.cjs";

const entries = (archive: Buffer) => {
	const files = new Map<string, Buffer>();
	let offset = 0;
	while (offset < archive.length && archive.readUInt32LE(offset) === 0x04034b50) {
		const compression = archive.readUInt16LE(offset + 8);
		const size = archive.readUInt32LE(offset + 18);
		const nameLength = archive.readUInt16LE(offset + 26);
		const extraLength = archive.readUInt16LE(offset + 28);
		const name = archive.subarray(offset + 30, offset + 30 + nameLength).toString();
		const start = offset + 30 + nameLength + extraLength;
		const data = archive.subarray(start, start + size);
		files.set(name, compression === 8 ? inflateRawSync(data) : data);
		offset = start + size;
	}
	return files;
};

const deck = [
	{ title: "Overview & intent", body: "Civilian briefing" },
	{ title: "Airport", body: "Live status", object: { title: "Harbor <Airport>", type: "Airport", props: [["Status", "Open"]] } },
];

test("document export rejects oversized decks", () => {
	expect(exportSize(Array.from({ length: MAX_EXPORT_SLIDES + 1 }, () => ({})))).toBe("slides");
	expect(exportSize([{ title: "x".repeat(MAX_EXPORT_TEXT + 1) }])).toBe("text");
	expect(exportSize(deck)).toBeUndefined();
	expect(exportSize(deck, "x".repeat(MAX_EXPORT_TEXT))).toBe("text");
});

test("PDF rendering limits simultaneous Chromium launches and releases slots after failure", async () => {
	const release = Promise.withResolvers<void>();
	const launches: string[] = [];
	const hold = async () => {
		launches.push("held");
		await release.promise;
		throw new Error("stop");
	};
	const first = slidesPdf("One", deck, hold).catch(() => undefined);
	const second = slidesPdf("Two", deck, hold).catch(() => undefined);
	await Promise.resolve();
	expect(await slidesPdf("Three", deck, hold)).toBeUndefined();
	release.resolve();
	await Promise.all([first, second]);
	expect(launches).toHaveLength(2);
	await expect(slidesPdf("After failure", deck, async () => { throw new Error("stop"); })).rejects.toThrow("stop");
	expect((await slidesPdf("Recovered", deck))?.subarray(0, 5).toString()).toBe("%PDF-");
});

test("PPTX export has one editable slide part per briefing slide", () => {
	const files = entries(slidesPptx("Harbor briefing", deck));
	expect(files.has("[Content_Types].xml")).toBe(true);
	expect(files.has("ppt/presentation.xml")).toBe(true);
	expect(files.has("ppt/slides/slide1.xml")).toBe(true);
	expect(files.has("ppt/slides/slide2.xml")).toBe(true);
	expect(files.get("ppt/slides/slide1.xml")?.toString()).toContain("Overview &amp; intent");
	expect(files.get("ppt/slides/slide2.xml")?.toString()).toContain("Harbor &lt;Airport&gt;");
	expect(files.get("ppt/presentation.xml")?.toString().match(/<p:sldId /g)).toHaveLength(2);
	const unusual = entries(slidesPptx("Unicode", [{ title: "Good😀\ufffe\uffff\ud800text", body: "Content" }]));
	const text = unusual.get("ppt/slides/slide1.xml")!.toString();
	expect(text).toContain("Good😀text");
	expect(text).not.toContain("\ufffe");
});

const origin = process.env.FOSSANTIR_SLIDES_ORIGIN;

test.skipIf(!origin)("document exports save current edits and download authorized persisted decks", async () => {
	const browser = await chromium.launch();
	const page = await browser.newPage();
	let id = "";
	try {
		const login = await page.request.post(`${origin}/login/password`, { headers: { origin: origin! }, data: { capToken: await capToken(origin!), username: process.env.FOSSANTIR_ADMIN_USERNAME, password: process.env.FOSSANTIR_ADMIN_PASSWORD } });
		expect(login.ok()).toBe(true);
		const created = await page.request.post(`${origin}/gotham/api/v1/decks`, { headers: { origin: origin! }, data: { title: "Civilian export", slides: deck.map((slide, i) => ({ ...slide, id: `slide-${i}`, kind: slide.object ? "object" : "text" })) } });
		id = (await created.json()).id;
		await page.goto(`${origin}/workspace/slidesHomeApp?deck=${id}`);
		await page.locator("#gx-sl-f-title").fill("Latest edit");
		const pptxPending = page.waitForEvent("download");
		await page.getByRole("button", { name: "Export", exact: true }).click();
		await page.getByRole("menuitem", { name: "PowerPoint (.pptx)" }).click();
		const pptx = await pptxPending;
		expect(pptx.suggestedFilename()).toBe("Civilian export.pptx");
		const files = entries(Buffer.from(await Bun.file(await pptx.path()).arrayBuffer()));
		expect(files.get("ppt/slides/slide1.xml")?.toString()).toContain("Latest edit");
		const pdfPending = page.waitForEvent("download");
		await page.getByRole("button", { name: "Export", exact: true }).click();
		await page.getByRole("menuitem", { name: "PDF (.pdf)" }).click();
		const pdf = await pdfPending;
		expect(pdf.suggestedFilename()).toBe("Civilian export.pdf");
		expect((await Bun.file(await pdf.path()).text()).match(/\/Type \/Page\b/g)).toHaveLength(2);
		expect((await fetch(`${origin}/gotham/api/v1/decks/${id}/export/pptx`)).status).toBe(401);
		const empty = await page.request.post(`${origin}/gotham/api/v1/decks`, { headers: { origin: origin! }, data: { title: "Empty export", slides: [] } });
		const emptyId = (await empty.json()).id;
		expect((await page.request.get(`${origin}/gotham/api/v1/decks/${emptyId}/export/pdf`)).status()).toBe(400);
		await page.request.delete(`${origin}/gotham/api/v1/decks/${emptyId}`, { headers: { origin: origin! } });
		const huge = await page.request.post(`${origin}/gotham/api/v1/decks`, { headers: { origin: origin! }, data: { title: "Huge export", slides: Array.from({ length: 501 }, (_, i) => ({ id: `big-${i}`, kind: "text", title: "Slide", body: "" })) } });
		const hugeId = (await huge.json()).id;
		expect((await page.request.get(`${origin}/gotham/api/v1/decks/${hugeId}/export/pptx`)).status()).toBe(413);
		await page.request.delete(`${origin}/gotham/api/v1/decks/${hugeId}`, { headers: { origin: origin! } });
		await page.request.delete(`${origin}/gotham/api/v1/decks/${id}`, { headers: { origin: origin! } });
		expect((await page.request.get(`${origin}/gotham/api/v1/decks/${id}/export/pdf`)).status()).toBe(404);
	} finally {
		if (id) await page.request.delete(`${origin}/gotham/api/v1/decks/${id}`, { headers: { origin: origin! } });
		await browser.close();
	}
});

test("PDF export scales long slide contents into one page without clipping", async () => {
	const lines = Array.from({ length: 250 }, (_, i) => `Line ${i + 1}`).join("\n");
	const pdf = await slidesPdf("Deck title ".repeat(100), [{ title: `${"X".repeat(300)}TAIL_MARKER`, body: lines }]);
	expect(pdf?.toString("latin1").match(/\/Type \/Page\b/g)).toHaveLength(1);
	const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
	const document = await getDocument({ data: new Uint8Array(pdf!) }).promise;
	const text = (await (await document.getPage(1)).getTextContent()).items.map((item) => ("str" in item ? item.str : "")).join(" ");
	expect(text).toContain("Line 1");
	expect(text).toContain("Line 250");
	expect(text).toContain("TAIL_MARKER");
});

test("PDF export renders one landscape page per briefing slide", async () => {
	const pdf = await slidesPdf("Harbor briefing", deck);
	expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
	const text = pdf.toString("latin1");
	expect(text.match(/\/Type \/Page\b/g)).toHaveLength(2);
	const box = text.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
	expect(Number(box?.[1])).toBeCloseTo(922, 0);
	expect(Number(box?.[2])).toBeCloseTo(518, 0);
});
