import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { type Mention, RichText } from "../../web/gotham/chat-text";

const render = (text: string, mentions: Mention[]) => renderToStaticMarkup(
	<RichText text={text} mentions={mentions} renderMention={(mention, key) => <span key={key} data-person={mention.pk}>@{mention.title}</span>} />,
);

test("renders the longest matching mention independently of mention order", () => {
	const mentions = [{ type: "user", pk: "ann", title: "Ann" }, { type: "user", pk: "anna", title: "Anna" }];
	for (const ordered of [mentions, [...mentions].reverse()]) {
		expect(render("Hello @Anna and @Ann!", ordered)).toBe('<span>Hello <span data-person="anna">@Anna</span> and <span data-person="ann">@Ann</span>!</span>');
	}
	expect(mentions.map((mention) => mention.pk)).toEqual(["ann", "anna"]);
});

test("keeps regex punctuation literal and code mentions unformatted", () => {
	const mentions = [{ type: "user", pk: "short", title: "A." }, { type: "user", pk: "long", title: "A. (Ops)" }];
	expect(render("@A. (Ops) `@A.`", mentions)).toBe('<span><span data-person="long">@A. (Ops)</span> <code>@A.</code></span>');
	expect(render("**@A. (Ops)**", mentions)).toBe('<span><strong><span data-person="long">@A. (Ops)</span></strong></span>');
});
