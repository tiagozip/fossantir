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

test("Activity panel renders persisted replies, New divider and resolved state", async () => {
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const root = `${import.meta.dir}/../..`;
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	let activity = { threads: [thread], events: [], readAt: "2026-01-02T12:00:00.000Z" };
	let failActivity = false;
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
		const page = await browser.newPage({ viewport: { width: 1165, height: 701 } });
		await page.goto(`${server.url}workspace/dossier?dossier=report`);
		const trigger = page.getByRole("button", { name: "Activity", exact: true });
		await trigger.click();
		const panel = page.getByRole("complementary", { name: "Activity" });
		await panel.getByText("New", { exact: true }).waitFor();
		expect(await trigger.getAttribute("aria-controls")).toBe(await panel.getAttribute("id"));
		expect(await panel.getByText("Please verify the distribution list.").isVisible()).toBe(true);
		expect(await panel.getByText("Verified against the latest roster.").isVisible()).toBe(true);
		const box = await panel.boundingBox();
		expect(box?.width).toBe(252);
		expect(await panel.evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(32, 36, 42)");
		expect(await panel.locator(".gx-ds-activity-head").evaluate((element) => {
			const style = getComputedStyle(element);
			return { bg: style.backgroundColor, height: element.getBoundingClientRect().height, border: style.borderBottomWidth, borderColor: style.borderBottomColor };
		})).toEqual({ bg: "rgb(32, 36, 42)", height: 34, border: "2px", borderColor: "rgb(40, 44, 49)" });
		expect(await panel.locator(".gx-ds-thread").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(48, 54, 62)");
		expect(await panel.locator(".gx-ds-thread > p").evaluate((element) => {
			const style = getComputedStyle(element);
			return { fontSize: style.fontSize, lineHeight: style.lineHeight };
		})).toEqual({ fontSize: "12px", lineHeight: "16.2px" });
		expect(await panel.locator(".gx-ds-activity-list").evaluate((element) => getComputedStyle(element).paddingLeft)).toBe("8px");
		expect(await panel.getByRole("textbox", { name: "Add a comment" }).evaluate((element) => getComputedStyle(element, "::placeholder").color)).toBe("rgb(171, 179, 191)");
		expect(await panel.locator(".gx-ds-thread-meta time").first().evaluate((element) => getComputedStyle(element).color)).toBe("rgb(163, 172, 185)");
		const longWord = "x".repeat(300);
		activity = { ...activity, threads: [{ ...activity.threads[0], body: longWord, replies: [{ ...activity.threads[0].replies[0], body: longWord }] }] };
		await page.getByRole("button", { name: "Close activity" }).click();
		await trigger.click();
		await panel.getByText(longWord).first().waitFor();
		const overflow = await panel.locator(".gx-ds-activity-list").evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth }));
		expect(overflow.scroll).toBe(overflow.client);
		activity = { threads: [thread], events: [], readAt: "2026-01-02T12:00:00.000Z" };
		await page.getByRole("button", { name: "Close activity" }).click();
		await trigger.click();
		await panel.getByText("New", { exact: true }).waitFor();
		await page.emulateMedia({ forcedColors: "active" });
		const divider = await page.evaluate(() => {
			const label = document.querySelector(".gx-ds-activity-new");
			return label ? { line: getComputedStyle(label, "::before").backgroundColor, canvas: getComputedStyle(document.body).backgroundColor } : undefined;
		});
		await page.emulateMedia({ forcedColors: "none" });
		expect(divider).toBeDefined();
		expect(divider?.line).not.toBe(divider?.canvas);
		await panel.getByRole("button", { name: "Reply…" }).click();
		const reply = panel.getByRole("textbox", { name: "Reply to Alex Morgan" });
		expect(await reply.evaluate((element) => element === document.activeElement)).toBe(true);
		await reply.fill("Acknowledged.");
		await panel.getByRole("button", { name: "Reply", exact: true }).click();
		await panel.getByText("Acknowledged.").waitFor();
		expect(await panel.getByRole("textbox", { name: "Reply to Alex Morgan" }).count()).toBe(0);
		await panel.getByRole("button", { name: "Resolve" }).click();
		expect(await panel.getByText("Resolved", { exact: true }).isVisible()).toBe(true);
		expect(await panel.getByRole("button", { name: "Reply…" }).count()).toBe(0);
		expect(await panel.locator(".gx-ds-thread").evaluate((element) => getComputedStyle(element).backgroundColor)).toBe("rgb(41, 46, 53)");
		await panel.getByRole("button", { name: "Reopen" }).click();
		await panel.getByRole("button", { name: "Reply…" }).waitFor();
		await panel.getByRole("button", { name: "Reply…" }).click();
		await panel.getByRole("textbox", { name: "Reply to Alex Morgan" }).fill("not submitted");
		await page.keyboard.press("Escape");
		await panel.waitFor({ state: "hidden" });
		expect(await trigger.evaluate((element) => element === document.activeElement)).toBe(true);

		activity = { threads: [], events: [], readAt: "2026-01-05T00:00:00.000Z" };
		await trigger.click();
		await page.getByText("No comments yet.").waitFor();
		await page.getByRole("button", { name: "Close activity" }).click();
		failActivity = true;
		await trigger.click();
		await page.getByRole("alert").filter({ hasText: "Could not load activity" }).waitFor();
		await page.getByRole("button", { name: "Close activity" }).click();
		failActivity = false;
		await page.setViewportSize({ width: 320, height: 500 });
		await trigger.click();
		const narrow = await page.getByRole("complementary", { name: "Activity" }).evaluate((element) => ({ client: element.clientWidth, scroll: element.scrollWidth, page: document.documentElement.scrollWidth }));
		expect(narrow).toEqual({ client: 320, scroll: 320, page: 320 });
		await page.emulateMedia({ forcedColors: "active" });
		const forced = await page.getByRole("textbox", { name: "Add a comment" }).evaluate((element) => ({ border: getComputedStyle(element).borderTopStyle, color: getComputedStyle(element).borderTopColor }));
		expect(forced.border).toBe("solid");
		expect(forced.color).not.toBe("rgba(0, 0, 0, 0)");
	} finally {
		await browser.close();
		await server.stop(true);
	}
}, 240_000);
