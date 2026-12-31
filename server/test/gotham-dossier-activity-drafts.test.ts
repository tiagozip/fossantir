import { expect, test } from "bun:test";
import { chromium } from "playwright";

const reportPath = "/gotham/api/v1/dossiers/report";
const activityPath = `${reportPath}/activity`;
const createdAt = "2026-01-02T10:00:00.000Z";
const thread = (id: string, displayName: string, body: string) => ({
	id, body, authorId: id, author: { id, displayName, username: id }, createdAt, updatedAt: createdAt, resolvedAt: null, replies: [] as { id: string; body: string; authorId: string; createdAt: string }[],
});

test.each(["comment failure", "reply success", "reply failure"] as const)("pending Dossier drafts survive %s as appropriate", async (scenario) => {
	const kind = scenario === "comment failure" ? "comment" : "reply";
	const build = await Bun.build({ entrypoints: [`${import.meta.dir}/fixtures/dossier-states.tsx`], target: "browser" });
	const script = await build.outputs[0].text();
	const first = thread("first", "Alex", "First thread");
	const second = thread("second", "Sam", "Second thread");
	const activity = { threads: [first, second], events: [] };
	const received = Promise.withResolvers<{ path: string; body: string }>();
	const release = Promise.withResolvers<void>();
	let held = false;
	const browser = await chromium.launch();
	try {
		const page = await browser.newPage();
		page.setDefaultTimeout(10_000);
		await page.route("http://dossier.test/**", async (route) => {
			const request = route.request();
			const path = new URL(request.url()).pathname;
			if (path === "/workspace/dossier") return route.fulfill({ contentType: "text/html", body: '<div id="root"></div><script type="module" src="/app.js"></script>' });
			if (path === "/app.js") return route.fulfill({ contentType: "application/javascript", body: script });
			if (path === reportPath) return route.fulfill({ json: { id: "report", title: "Report", objects: [], content: [] } });
			if (path.startsWith(activityPath)) {
				if (request.method() === "GET") return route.fulfill({ json: activity });
				const { body } = request.postDataJSON() as { body: string };
				if (body === "Submitted text" && !held) {
					held = true;
					received.resolve({ path, body });
					await release.promise;
					if (scenario !== "reply success") return route.fulfill({ status: 503, json: {} });
				}
				if (path === activityPath) activity.threads.push(thread("comment", "Me", body));
				else (path.includes("/first/") ? first : second).replies.push({ id: "reply", body, authorId: "me", createdAt });
				return route.fulfill({ json: activity });
			}
			return route.fulfill({ json: { data: [] } });
		});
		await page.goto("http://dossier.test/workspace/dossier?dossier=report", { waitUntil: "domcontentloaded" });
		await page.getByRole("button", { name: "Activity", exact: true }).click();
		const panel = page.getByRole("complementary", { name: "Activity" });
		const openReply = (text: string) => panel.getByRole("article").filter({ hasText: text }).getByRole("button", { name: "Reply…" }).click();
		await panel.getByText("First thread", { exact: true }).waitFor();
		if (kind === "reply") await openReply("First thread");
		const draft = panel.getByRole("textbox", { name: kind === "comment" ? "Add a comment" : "Reply to Alex" });
		const submit = panel.getByRole("button", { name: kind === "comment" ? "Comment" : "Reply", exact: true });
		await draft.fill("Submitted text");
		await submit.click();
		expect(await received.promise).toEqual({ path: kind === "comment" ? activityPath : `${activityPath}/first/replies`, body: "Submitted text" });
		await draft.press("End");
		await draft.press("!");
		if (kind === "comment") {
			expect(await draft.inputValue()).toBe("Submitted text");
			release.resolve();
			await panel.getByRole("alert").waitFor();
			expect(await draft.inputValue()).toBe("Submitted text");
			await draft.fill("Retried comment");
			await submit.click();
			await panel.getByText("Retried comment", { exact: true }).waitFor();
			expect(await draft.inputValue()).toBe("");
		} else {
			const pendingValue = await draft.inputValue();
			await openReply("Second thread");
			const nextDraft = panel.getByRole("textbox", { name: "Reply to Sam" });
			await nextDraft.fill("New reply draft");
			release.resolve();
			const posted = panel.getByRole("article").filter({ hasText: "First thread" }).getByText("Submitted text", { exact: true });
			const alert = panel.getByRole("alert");
			if (scenario === "reply failure") {
				await alert.waitFor();
				expect(await posted.count()).toBe(0);
			} else await posted.waitFor();
			expect(await nextDraft.count()).toBe(1);
			expect(await nextDraft.inputValue()).toBe("New reply draft");
			expect(pendingValue).toBe("Submitted text");
			if (scenario === "reply failure") {
				await openReply("First thread");
				expect(await draft.inputValue()).toBe("Submitted text");
				await submit.click();
				await posted.waitFor();
				expect(await draft.count()).toBe(0);
				expect(await alert.count()).toBe(0);
				await openReply("Second thread");
				expect(await nextDraft.inputValue()).toBe("New reply draft");
			}
			await submit.click();
			await panel.getByRole("article").filter({ hasText: "Second thread" }).getByText("New reply draft", { exact: true }).waitFor();
			expect(await nextDraft.count()).toBe(0);
		}
	} finally {
		release.resolve();
		await browser.close();
	}
});
