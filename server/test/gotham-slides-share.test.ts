import { expect, test } from "bun:test";
import { copyShareLink, SLIDES_SHARE_FAILURE, SLIDES_SHARE_SUCCESS } from "../../web/gotham/slides-share";

test("share reports clipboard success", async () => {
	const copied: string[] = [];
	expect(await copyShareLink({ writeText: async (value) => { copied.push(value); } }, "https://localhost/workspace/slidesHomeApp?deck=a")).toBe(SLIDES_SHARE_SUCCESS);
	expect(copied).toEqual(["https://localhost/workspace/slidesHomeApp?deck=a"]);
});

test("share reports unavailable or denied clipboard", async () => {
	expect(await copyShareLink(undefined, "https://localhost")).toBe(SLIDES_SHARE_FAILURE);
	expect(await copyShareLink({ writeText: async () => { throw new Error("denied"); } }, "https://localhost")).toBe(SLIDES_SHARE_FAILURE);
});
