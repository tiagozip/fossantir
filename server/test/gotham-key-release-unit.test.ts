import { expect, test } from "bun:test";
import { createKeyOrigins } from "../../web/gotham/key-release";

const a = new EventTarget();
const b = new EventTarget();

test("key origins pair a release with the element that saw its press", () => {
	const origins = createKeyOrigins(() => false);
	expect(origins.up({ key: " " }, a)).toBe(true);
	expect(origins.down({ key: "Enter" }, a)).toBe(false);
	expect(origins.down({ key: "Enter", repeat: true }, a)).toBe(false);
	expect(origins.up({ key: "Enter" }, a)).toBe(false);
	expect(origins.up({ key: "Enter" }, a)).toBe(true);
	origins.down({ key: "Enter" }, a);
	expect(origins.down({ key: "Enter", repeat: true }, b)).toBe(true);
	expect(origins.up({ key: "Enter" }, b)).toBe(true);
	origins.down({ key: "Enter" }, a);
	expect(origins.up({ key: " " }, a)).toBe(true);
	expect(origins.up({ key: "Enter" }, a)).toBe(false);
	origins.down({ key: " " }, a);
	origins.reset();
	expect(origins.up({ key: " " }, a)).toBe(true);
	expect(origins.down({ key: "Tab", repeat: true }, a)).toBe(false);
	expect(origins.up({ key: "Tab" }, a)).toBe(false);
});

test("a control that replaced the pressed one keeps its release", () => {
	const origins = createKeyOrigins((origin, target) => origin === a && target === b);
	origins.down({ key: "Enter" }, a);
	expect(origins.down({ key: "Enter", repeat: true }, b)).toBe(false);
	expect(origins.up({ key: "Enter" }, b)).toBe(false);
});
