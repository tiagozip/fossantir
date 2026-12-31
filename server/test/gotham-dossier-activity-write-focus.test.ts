import { expect, test } from "bun:test";
import { chromium } from "playwright";

const reportPath = "/gotham/api/v1/dossiers/report";
const activityPath = `${reportPath}/activity`;
const createdAt = "2026-01-02T10:00:00.000Z";

test.each([1165, 320])("Activity keeps keyboard focus during and after writes at %ipx", async (width) => {
	const root = `${import.meta.dir}/../..`;
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const css = (await Promise.all(["node_modules/@blueprintjs/core/lib/css/blueprint.css", "web/gotham/gotham.css", "web/gotham/dossier.css", "web/gotham/dossier-frame.css"].map((path) => Bun.file(`${root}/${path}`).text()))).join("\n");
	const thread = { id: "first", body: "First thread", authorId: "alex", author: { id: "alex", displayName: "Alex", username: "alex" }, createdAt, updatedAt: createdAt, resolvedAt: null as string | null, replies: [] as { id: string; body: string; authorId: string; createdAt: string }[] };
	const activity = { threads: [thread], events: [] };
	const gates = Array.from({ length: 6 }, () => Promise.withResolvers<void>());
	let writes = 0;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage({ viewport: { width, height: 701 } });
		page.setDefaultTimeout(8_000);
		await page.route("http://dossier.test/**", async (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/dossier") return route.fulfill({ contentType: "text/html", body: '<!doctype html><html class="bp6-dark"><head><link rel="stylesheet" href="/app.css"></head><body class="bp6-dark"><div id="root" style="height:100vh"></div><script type="module" src="/app.js"></script></body></html>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
			if (path === "/app.css") return route.fulfill({ contentType: "text/css", body: css });
			if (path === reportPath) return route.fulfill({ json: { id: "report", title: "Report", objects: [], content: [] } });
			if (!path.startsWith(activityPath)) return route.fulfill({ json: { data: [] } });
			if (request.method() === "GET") return route.fulfill({ json: activity });
			const index = writes++;
			await gates[index]?.promise;
			if (index === 0) return route.fulfill({ status: 503, json: {} });
			const { body, resolved } = request.postDataJSON() as { body: string; resolved: boolean };
			const stamp = `2026-01-02T10:00:0${index}.000Z`;
			if (path === activityPath) activity.threads.push({ ...thread, id: `comment-${index}`, body, createdAt: stamp, updatedAt: stamp, replies: [] });
			else if (path.endsWith("/replies")) {
				thread.replies.push({ id: "reply", body, authorId: "alex", createdAt: stamp });
				thread.updatedAt = stamp;
			} else {
				thread.resolvedAt = resolved ? stamp : null;
				thread.updatedAt = stamp;
			}
			activity.threads.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
			return route.fulfill({ json: activity });
		});
		await page.goto("http://dossier.test/workspace/dossier?dossier=report");
		await page.getByRole("button", { name: "Activity", exact: true }).click();
		const panel = page.getByRole("complementary", { name: "Activity" });
		const article = panel.getByRole("article").filter({ hasText: "First thread" });
		const comment = panel.getByRole("textbox", { name: "Add a comment" });
		const submit = panel.getByRole("button", { name: "Comment", exact: true });
		const reply = article.getByRole("button", { name: "Reply…", exact: true });
		const resolve = article.getByRole("button", { name: "Resolve", exact: true });
		const reopen = article.getByRole("button", { name: "Reopen", exact: true });
		const focused = (locator: typeof comment) => locator.evaluate((element) => document.activeElement === element);
		await article.waitFor();
		await comment.fill("Comment draft");
		await submit.press("Enter");
		await panel.locator(".gx-ds-activity-compose .bp6-spinner").waitFor();
		expect(await focused(comment)).toBe(true);
		gates[0]?.resolve();
		await panel.getByRole("alert").waitFor();
		expect(await comment.inputValue()).toBe("Comment draft");
		expect(await focused(comment)).toBe(true);
		await submit.press("Enter");
		await panel.locator(".gx-ds-activity-compose .bp6-spinner").waitFor();
		gates[1]?.resolve();
		await panel.getByText("Comment draft", { exact: true }).waitFor();
		expect(await focused(comment)).toBe(true);
		await reply.press("Enter");
		const replyDraft = article.getByRole("textbox", { name: "Reply to Alex" });
		await replyDraft.fill("A reply");
		await comment.focus();
		await reply.press("Enter");
		expect(await focused(replyDraft)).toBe(true);
		expect(await replyDraft.inputValue()).toBe("A reply");
		await article.getByRole("button", { name: "Reply", exact: true }).press("Enter");
		await article.locator(".gx-ds-reply-form .bp6-spinner").waitFor();
		expect(await focused(reply)).toBe(true);
		gates[2]?.resolve();
		await article.getByText("A reply", { exact: true }).waitFor();
		expect(await focused(reply)).toBe(true);
		await comment.fill("Later thread");
		await submit.press("Enter");
		gates[3]?.resolve();
		await panel.getByText("Later thread", { exact: true }).waitFor();
		await resolve.press("Enter");
		await article.locator(".gx-ds-thread-actions .bp6-spinner").waitFor();
		const hasOutline = () => article.evaluate((element) => {
			const style = getComputedStyle(element);
			return style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0;
		});
		expect(await focused(article)).toBe(true);
		expect(await hasOutline()).toBe(true);
		await page.emulateMedia({ forcedColors: "active" });
		expect(await hasOutline()).toBe(true);
		await page.emulateMedia({ forcedColors: "none" });
		gates[4]?.resolve();
		await reopen.waitFor();
		expect(await panel.getByRole("article").last().getByText("First thread", { exact: true }).isVisible()).toBe(true);
		expect(await focused(article)).toBe(true);
		await page.keyboard.press("Tab");
		expect(await focused(reopen)).toBe(true);
		await page.keyboard.press("Enter");
		await article.locator(".gx-ds-thread-actions .bp6-spinner").waitFor();
		await comment.focus();
		gates[5]?.resolve();
		await resolve.waitFor();
		expect(await focused(comment)).toBe(true);
		expect(writes).toBe(6);
	} finally {
		for (const gate of gates) gate.resolve();
		await browser.close();
	}
});
