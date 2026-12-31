import { expect, test } from "bun:test";
import service from "../services/ai-fde";

const preview = async (subject: string, link: string) => {
	const url = new URL("http://localhost/ai-fde/api/preview/email");
	const response = await service.handle({
		req: new Request(url), url, path: url.pathname, method: "PUT",
		body: async () => ({ subject, body: [
			{ type: "paragraph", paragraph: { text: "<customer> & account" } },
			{ type: "button", button: { text: "Open", link } },
		] }),
	});
	expect(response?.status).toBe(200);
	return (await response?.json()).content;
};

test("PUT /preview/email renders supplied content and escapes unsafe HTML and links", async () => {
	const first = await preview("Daily <report>", "https://example.com/?a=1&b=2");
	expect(first).toContain("Daily &lt;report&gt;");
	expect(first).toContain("&lt;customer&gt; &amp; account");
	expect(first).toContain('href="https://example.com/?a=1&amp;b=2"');
	const second = await preview("Weekly", "javascript:alert(1)");
	expect(second).toContain("Weekly");
	expect(second).not.toContain("javascript:");
	expect(second).not.toBe(first);
});
