import { expect, test } from "bun:test";
import { profileRedirect } from "../lib/profile-route";

test("own profile and the bare route open the settings profile editor", () => {
	expect(profileRedirect("/workspace/profile", "u1")).toBe(
		"/workspace/settings/profile",
	);
	expect(profileRedirect("/workspace/profile/", "u1")).toBe(
		"/workspace/settings/profile",
	);
	expect(profileRedirect("/workspace/profile/u1", "u1")).toBe(
		"/workspace/settings/profile",
	);
	expect(profileRedirect("/workspace/profile/current", "u1")).toBe(
		"/workspace/settings/profile",
	);
});

test("another user opens their user details page", () => {
	expect(profileRedirect("/workspace/profile/u2", "u1")).toBe(
		"/workspace/settings/users/u2",
	);
});

test("other paths are untouched", () => {
	expect(profileRedirect("/workspace/profiles", "u1")).toBeUndefined();
	expect(profileRedirect("/workspace/profile/a/b", "u1")).toBeUndefined();
	expect(profileRedirect("/workspace/settings", "u1")).toBeUndefined();
});
