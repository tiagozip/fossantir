import { expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import type { Service } from "../router";
import { stageMonitorAction } from "../lib/staged-actions";
import staged from "../services/staged-actions";
import { monitors } from "../services/object-sentinel";

const suffix = crypto.randomUUID().slice(0, 8);

const as = (id: string, username: string): CurrentUser => ({
	id,
	username,
	displayName: username,
	email: "",
	isAdmin: false,
});

const call = async (user: CurrentUser, method: string, route: string, payload: unknown) => {
	const url = new URL(`http://localhost/ai-fde/api/staged-actions/v0/${route}`);
	return userContext.run(user, () =>
		(staged as Service).handle({
			req: new Request(url, { method, body: JSON.stringify(payload) }),
			url,
			path: url.pathname,
			method,
			body: async () => payload,
		}),
	);
};

const seedMonitor = (ownerId: string) => {
	const rid = `ri.object-sentinel.main.monitor.${suffix}-${crypto.randomUUID().slice(0, 8)}`;
	monitors.set(rid, {
		versions: [
			{
				name: "owner-monitor",
				logic: {},
				metadata: { rid, version: 1, createdBy: ownerId },
			},
		],
		published: undefined,
		mutedBy: new Set(),
	});
	return rid;
};

test("another user cannot read or review a monitor's staged actions", async () => {
	const owner = as((await createUser({ username: `sa-owner-${suffix}`, isAdmin: false })).id, `sa-owner-${suffix}`);
	const attacker = as((await createUser({ username: `sa-attacker-${suffix}`, isAdmin: false })).id, `sa-attacker-${suffix}`);
	const monitorRid = seedMonitor(owner.id);
	const actionId = await stageMonitorAction(monitorRid, {
		rid: `ri.actions.main.action-type.modify-${suffix}`,
		monitorEventId: crypto.randomUUID(),
		fromEffect: "review",
		triggeredBy: { type: "objects", objects: [] },
		parameters: { objectRid: `ri.phonograph2-objects.main.object.${suffix}.a`, owner: "secret" },
	});

	const ownerList = await call(owner, "PUT", "staged-actions", { monitorRid });
	expect(ownerList?.status).toBe(200);
	expect((await ownerList?.json()).stagedActions.map((a: { id: string }) => a.id)).toEqual([actionId]);

	const leaked = await call(attacker, "PUT", "staged-actions", { monitorRid });
	expect(leaked?.status).toBe(403);

	const reviewed = await call(attacker, "PUT", "monitors-rejectStagedAction", {
		monitorRid,
		actionInReviewIds: [actionId],
		reason: "takeover",
	});
	expect(reviewed?.status).toBe(403);

	const stillOpen = await call(owner, "PUT", "staged-actions", { monitorRid, reviewStatus: "OPEN" });
	expect((await stillOpen?.json()).stagedActions.map((a: { id: string }) => a.id)).toEqual([actionId]);
});
