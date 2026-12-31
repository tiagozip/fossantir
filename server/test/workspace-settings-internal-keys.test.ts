import { expect, test } from "bun:test";
import { fallbackUser, userContext } from "../lib/current-user";
import { enrollmentRid, setUserConnectionPathPrefixes } from "../lib/workspace-settings-store";
import settings from "../services/workspace-settings";
import { operationRequest } from "./operation-request";

const member = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: false };
const admin = { ...fallbackUser, id: crypto.randomUUID(), isAdmin: true };

test("non-admins cannot read internal enrollment settings such as connection path limits", async () => {
	const target = crypto.randomUUID();
	await setUserConnectionPathPrefixes(target, ["/srv/secret-share"]);
	const read = (body: unknown) =>
		operationRequest(settings, `/enrollments/${enrollmentRid}/settings`, "POST", body);
	for (const body of [{}, { settingNames: ["FOSSANTIR_CONNECTION_PATH_LIMITS"] }]) {
		const seen = await userContext.run(member, () => read(body));
		expect(JSON.stringify(seen)).not.toContain("/srv/secret-share");
	}
	const batch = await userContext.run(member, () =>
		operationRequest(settings, "/organizations/batch-v2", "POST", { organizationRids: [enrollmentRid] }),
	);
	expect(JSON.stringify(batch)).not.toContain("/srv/secret-share");
	const adminView = await userContext.run(admin, () => read({ settingNames: ["FOSSANTIR_CONNECTION_PATH_LIMITS"] }));
	expect(JSON.stringify(adminView)).toContain("/srv/secret-share");
	await setUserConnectionPathPrefixes(target, null);
});
