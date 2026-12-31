import { expect, test } from "bun:test";
import { defaultProfile, readBoardProfile, remapChecks } from "../../web/gotham/workbench-profile";

test("legacy profile defaults keep completion by requirement identity without inventing source configuration", () => {
	expect(readBoardProfile(undefined)).toBeUndefined();
	expect(defaultProfile.tabs.map((tab) => tab.label)).toEqual(["Checklist", "Profile", "Links", "Activity"]);
	const reordered = [defaultProfile.checklist[1], defaultProfile.checklist[0], { id: "new", label: "Review permit" }];
	expect(remapChecks([true, false, true, false], defaultProfile.checklist, reordered)).toEqual([false, true, false]);
	expect(remapChecks([true], defaultProfile.checklist, defaultProfile.checklist)).toEqual([true, false, false, false]);
	expect(remapChecks([true], defaultProfile.checklist, [])).toEqual([]);
});

test("profile schema rejects unsupported, ambiguous and empty configuration", () => {
	expect(readBoardProfile(defaultProfile)).toEqual(defaultProfile);
	for (const value of [null, {}, { ...defaultProfile, version: 2 }, { ...defaultProfile, tabs: [] }, { ...defaultProfile, tabs: [defaultProfile.tabs[0], defaultProfile.tabs[0]] }, { ...defaultProfile, checklist: [{ id: "a", label: " " }] }, { ...defaultProfile, tabs: [{ id: "bad", label: "Bad", kind: "inert" }] }, { ...defaultProfile, tabs: [{ id: "p", label: "Properties", kind: "properties", selection: { objectType: "case", keys: [] } }] }]) expect(readBoardProfile(value)).toBeUndefined();
	const profile = { ...defaultProfile, tabs: [...defaultProfile.tabs, { id: "permit", kind: "properties", label: "Permit", selection: { objectType: "case", keys: ["status"] } }] };
	expect(readBoardProfile(profile)?.tabs).toHaveLength(5);
	expect(readBoardProfile({ ...profile, tabs: [profile.tabs[0], { ...profile.tabs[0], id: "duplicate-checklist" }] })).toBeUndefined();
});
