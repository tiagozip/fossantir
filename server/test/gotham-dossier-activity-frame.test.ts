import { expect, test } from "bun:test";
import { chromium } from "playwright";

const thread = {
	id: "thread-1",
	body: "Please verify the distribution list.",
	authorId: "author-1",
	author: { id: "author-1", displayName: "Alex Morgan", username: "alex" },
	createdAt: "2026-01-02T10:00:00.000Z",
	updatedAt: "2026-01-03T11:00:00.000Z",
	resolvedAt: null,
	replies: [{ id: "reply-1", body: "Verified against the latest roster.", authorId: "author-2", author: { id: "author-2", displayName: "Sam Lee", username: "sam" }, createdAt: "2026-01-03T11:00:00.000Z" }],
};

test("Activity panel threads stay reachable in short desktop viewports", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	let activity = { threads: Array.from({length: 12}, (_, i) => ({ ...thread, id: `t${i}` })), events: [], readAt: "2026-01-02T12:00:00.000Z" };
	const failActivity = false;
	const server = Bun.serve({
		port: 0,
		async fetch(request) {
			const url = new URL(request.url);
			if (url.pathname === "/app.js") return new Response(build.outputs[0], { headers: { "content-type": "application/javascript" } });
			if (url.pathname === "/app.css") return new Response(css, { headers: { "content-type": "text/css" } });
			if (url.pathname === "/gotham/api/v1/dossiers/report/activity") {
				if (request.method === "GET") return failActivity ? Response.json({}, { status: 500 }) : Response.json(activity);
				if (url.pathname.endsWith("/resolve")) return Response.json(activity);
			}
			if (url.pathname.endsWith("/activity/thread-1/replies")) {
				const { body } = await request.json() as { body: string };
				activity = { ...activity, threads: [{ ...activity.threads[0], updatedAt: "2026-01-04T09:00:00.000Z", replies: [...activity.threads[0].replies, { id: "reply-2", body, authorId: "author-1", author: thread.author, createdAt: "2026-01-04T09:00:00.000Z" }] }] };
				return Response.json(activity);
			}
			if (url.pathname.endsWith("/activity/thread-1/resolve")) {
				const resolved = (await request.json() as { resolved: boolean }).resolved;
				activity = { ...activity, threads: [{ ...activity.threads[0], updatedAt: "2026-01-04T10:00:00.000Z", resolvedAt: resolved ? "2026-01-04T10:00:00.000Z" : null }] };
				return Response.json(activity);
			}
			if (url.pathname === "/gotham/api/v1/dossiers/report") return Response.json({ id: "report", title: "Report", objects: [], content: [{ type: "h1", spans: [{ text: "Summary" }] }] });
			if (url.pathname === "/api/v2/ontologies/fossantir/objectTypes") return Response.json({ data: [] });
			if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/gotham/api/")) return Response.json({ data: [] });
			return new Response('<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>', { headers: { "content-type": "text/html" } });
		},
	});

	const browser = await chromium.launch();
	try {
		for (const [width, height] of [[1165, 300], [1165, 200], [1165, 150], [1165, 120], [801, 200]]) {
			const page = await browser.newPage({ viewport: { width, height } });
			await page.goto(`${server.url}workspace/dossier?dossier=report`);
			await page.getByRole("button", { name: "Activity", exact: true }).click();
			const panel = page.getByRole("complementary", { name: "Activity" });
			const last = panel.locator(".gx-ds-thread").last();
			await last.waitFor();
			const reply = last.getByRole("button", { name: "Reply…" });
			await reply.scrollIntoViewIfNeeded();
			const box = await reply.boundingBox();
			expect(box && box.y >= 0 && box.y + box.height <= height + 1).toBe(true);
			await reply.click();
			const replyField = last.getByRole("textbox", { name: "Reply to Alex Morgan" });
			await replyField.scrollIntoViewIfNeeded();
			const replyBox = await replyField.boundingBox();
			expect(replyBox && replyBox.y >= 0 && replyBox.y + replyBox.height <= height + 1).toBe(true);
			await replyField.fill("Seen.");
			const comment = panel.getByRole("textbox", { name: "Add a comment" });
			await comment.scrollIntoViewIfNeeded();
			const field = await comment.boundingBox();
			expect(field && field.y >= 0 && field.y + field.height <= height + 1).toBe(true);
			const frame = await panel.evaluate((element) => ({ width: element.getBoundingClientRect().width, bottom: element.getBoundingClientRect().bottom, page: document.documentElement.scrollWidth }));
			expect(frame).toEqual({ width: 252, bottom: height, page: width });
			await page.close();
		}
		for (const [width, height] of [[800, 300], [320, 160], [200, 160]]) {
			const narrow = await browser.newPage({ viewport: { width, height } });
			try {
				await narrow.goto(`${server.url}workspace/dossier?dossier=report`);
				await narrow.getByRole("button", { name: "Activity", exact: true }).click();
				const aside = narrow.getByRole("complementary", { name: "Activity" });
				const lastReply = aside.locator(".gx-ds-thread").last().getByRole("button", { name: "Reply…" });
				await lastReply.scrollIntoViewIfNeeded();
				const replyBox = await lastReply.boundingBox();
				expect(replyBox && replyBox.y >= 0 && replyBox.y + replyBox.height <= height + 1).toBe(true);
				await lastReply.click();
				const replyField = aside.locator(".gx-ds-thread").last().getByRole("textbox", { name: "Reply to Alex Morgan" });
				await replyField.scrollIntoViewIfNeeded();
				const box = await replyField.boundingBox();
				expect(box && box.y >= 0 && box.y + box.height <= height + 1).toBe(true);
				const frame = await aside.evaluate((element) => ({ width: element.getBoundingClientRect().width, page: document.documentElement.scrollWidth }));
				expect(frame).toEqual({ width, page: width });
			} finally {
				await narrow.close();
			}
		}
		const page = await browser.newPage({ viewport: { width: 1165, height: 701 } });
		await page.goto(`${server.url}workspace/dossier?dossier=report`);
		await page.getByRole("button", { name: "Activity", exact: true }).click();
		const panel = page.getByRole("complementary", { name: "Activity" });
		await panel.locator(".gx-ds-thread").first().waitFor();
		if (process.env.CAPTURE_OUT) await page.screenshot({ path: process.env.CAPTURE_OUT });
		const rail = await page.evaluate(() => {
			const box = (selector: string) => { const r = (document.querySelector(selector) as Element).getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; };
			return { toolbar: box(".gx-ds-toolbar"), activity: box(".gx-ds-activity"), outline: box(".gx-ds-outline"), page: box(".gx-ds-page"), frame: box(".gx-ds") };
		});
		expect(rail.activity).toEqual([913, rail.frame[1], 252, rail.frame[3]]);
		expect(rail.toolbar).toEqual([0, rail.frame[1], 913, 37]);
		expect(rail.outline).toEqual([0, rail.frame[1] + 37, 260, rail.frame[3] - 37]);
		expect(rail.page).toEqual([260, rail.frame[1] + 37, 653, rail.frame[3] - 37]);
		const toolbar = page.locator(".gx-ds-toolbar");
		expect(await toolbar.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		await panel.getByRole("button", { name: "Close activity" }).click();
		await panel.waitFor({ state: "hidden" });
		const closed = await page.evaluate(() => { const r = (document.querySelector(".gx-ds-toolbar") as Element).getBoundingClientRect(); return [r.width, getComputedStyle(document.querySelector(".gx-ds") as Element).display]; });
		expect(closed).toEqual([1165, "flex"]);
		await page.getByRole("button", { name: "Activity", exact: true }).click();
		await panel.locator(".gx-ds-thread").first().waitFor();
		const tall = await panel.evaluate((element) => ({ overflow: getComputedStyle(element).overflowY, list: getComputedStyle(element.querySelector(".gx-ds-activity-list") as Element).overflowY, height: element.getBoundingClientRect().height }));
		expect(tall).toEqual({ overflow: "visible", list: "auto", height: rail.frame[3] });
		await page.emulateMedia({ forcedColors: "active" });
		const divider = await panel.locator(".gx-ds-activity-new").evaluate((element) => {
			const canvas = getComputedStyle(document.body).backgroundColor;
			return [getComputedStyle(element, "::before"), getComputedStyle(element, "::after")].map((style) => style.backgroundColor !== canvas && style.backgroundColor !== "rgba(0, 0, 0, 0)");
		});
		expect(divider).toEqual([true, true]);
		await page.emulateMedia({ forcedColors: "none" });
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
