import { afterAll, beforeAll, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { migrate } from "../db";
import { addMember, createGroup, createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { recordsNow, warmRecords } from "../lib/dataset-records";
import { modifyOntology } from "../lib/ontology-changes";
import { registerExtraSeed } from "../lib/seed-extra";
import { listWebhookExecutions } from "../lib/webhook-runtime";
import type { Ctx } from "../router";
import actionsService from "../services/actions";
import { listNotifications } from "../services/notifications";
import { settleActionWrites } from "../services/objects-writeback";
import { ontologyV2ActionsService } from "../services/ontology-v2-actions";
import webhooksService from "../services/webhooks";

type Obj = Record<string, unknown>;

registerExtraSeed();

const suffix = randomUUID().slice(0, 6);
const airportsRid = "ri.foundry.main.dataset.airports";
const received: { path: string; body: string }[] = [];
let rejectPre = false;

const receiver = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	async fetch(req) {
		const path = new URL(req.url).pathname;
		received.push({ path, body: await req.text() });
		if (path === "/pre" && rejectPre) return new Response("no", { status: 422 });
		return Response.json({ ok: true });
	},
});
const base = `http://127.0.0.1:${receiver.port}`;

const asUser = (user: { id: string; username: string; displayName: string; email: string }) =>
	({
		id: user.id,
		username: user.username,
		displayName: user.displayName,
		email: user.email,
		isAdmin: true,
		roles: [],
		directRoles: [],
		inheritedRoles: [],
	}) as CurrentUser;

const call = (
	user: CurrentUser,
	service: { handle: (ctx: Ctx) => Promise<Response | undefined> | Response | undefined },
	path: string,
	body: unknown,
) =>
	userContext.run(user, async () => {
		const url = new URL(`http://localhost${path}`);
		const response = await service.handle({
			path,
			url,
			method: "POST",
			req: new Request(url, { method: "POST" }),
			body: async () => body,
		});
		if (!response) throw new Error(`no response for ${path}`);
		return { status: response.status, data: (await response.json()) as Obj };
	});

let operator: CurrentUser;
let watcher: CurrentUser;
let outsider: CurrentUser;
let actionTypeRid = "";
let preRid = "";
let postRid = "";
const apiName = `effects-probe-${suffix}`;
const param = (id: string) => `ri.actions.main.parameter.${apiName}.${id}`;

beforeAll(async () => {
	process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE = "1";
	await migrate();
	operator = asUser(await createUser({ username: `effects-operator-${suffix}` }));
	watcher = asUser(await createUser({ username: `effects-watcher-${suffix}` }));
	outsider = asUser(await createUser({ username: `effects-outsider-${suffix}` }));
	const crew = await createGroup(`effects-crew-${suffix}`);
	await addMember(crew.id, operator.id);
	const hook = async (name: string, path: string, inputs: string[]) =>
		(
			await call(operator, webhooksService, "/webhooks/api/webhooks", {
				name: `${name}-${suffix}`,
				url: `${base}${path}`,
				execution: {
					method: "POST",
					url: `${base}${path}`,
					body: Object.fromEntries(inputs.map((input) => [input, `{{input.${input}}}`])),
					inputs,
				},
			})
		).data.rid as string;
	preRid = await hook("pre", "/pre", ["code"]);
	postRid = await hook("post", "/post", ["code", "city", "actionRid"]);
	const created = await modifyOntology({
		actionTypesToCreate: {
			probe: {
				apiName,
				logic: {
					rules: [
						{
							type: "addObjectRule",
							addObjectRule: {
								objectTypeId: "airports",
								propertyValues: {
									code: { type: "parameterId", parameterId: "code" },
									city: { type: "parameterId", parameterId: "city" },
								},
							},
						},
					],
				},
				parameters: {
					code: { type: { type: "string", string: {} } },
					city: { type: { type: "string", string: {} } },
				},
				webhooks: {
					synchronousPreWritebackWebhook: { webhookRid: preRid },
					asynchronousPostWritebackWebhooks: [{ webhookRid: postRid }],
				},
				notifications: [
					{
						body: {
							type: "templateNotification",
							templateNotification: {
								shortBody: {
									basic: { heading: "Airport {{code}} added", content: "City {{city}}" },
								},
							},
						},
						toRecipients: { type: "static", static: { userIds: [watcher.id] } },
					},
				],
				validations: {
					crew: {
						condition: { type: "groupMembership", groupMembership: { groupId: crew.id } },
						failureMessage: "Only the crew can add airports",
					},
				},
			},
		},
	});
	actionTypeRid = created.createdActionTypeRids.probe as string;
});

afterAll(() => {
	delete process.env.FOSSANTIR_WEBHOOK_ALLOW_PRIVATE;
	receiver.stop(true);
});

const airport = async (code: string) => {
	await warmRecords(airportsRid);
	return (recordsNow(airportsRid) as Obj[]).find((row) => row.code === code);
};

test("apply runs the pre webhook, writes, then fires the post webhook and notification", async () => {
	const code = `Q${suffix}`.toUpperCase();
	received.length = 0;
	const applied = await call(operator, actionsService, "/actions/api/actions", {
		actionTypeRid,
		parameters: { [param("code")]: code, [param("city")]: "Probeville" },
	});
	expect(applied.status).toBe(200);
	const actionRid = applied.data.actionRid as string;
	await settleActionWrites();
	expect(received.map((entry) => entry.path)).toEqual(["/pre", "/post"]);
	expect(JSON.parse(received[1].body)).toEqual({ code, city: "Probeville", actionRid });
	expect(listWebhookExecutions(postRid)[0].status).toBe("succeeded");
	expect((await airport(code))?.city).toBe("Probeville");

	const inbox = userContext.run(watcher, () => listNotifications());
	const note = inbox.find((item) => item.notification.arguments.actionRid === actionRid);
	expect(note?.notification.type).toBe("actions:action-triggered");
	expect(note?.notification.arguments.shortHeading).toBe(`Airport ${code} added`);
	expect(note?.notification.arguments.shortContent).toBe("City Probeville");

	const log = await call(operator, actionsService, "/actions/api/actions/log/object/batch", {
		filter: {
			actionTypeFilter: { type: "noFilter", noFilter: {} },
			objectLocatorFilter: {
				type: "objectEditedOrUsedAsParameter",
				objectEditedOrUsedAsParameter: {
					objectFilters: [
						{
							actionTypeFilter: { type: "noFilter", noFilter: {} },
							objectLocator: {
								objectTypeId: "airports",
								primaryKey: { code: { type: "string", string: code } },
							},
						},
					],
				},
			},
		},
		batchSize: 10,
	});
	const entries = log.data.values as Obj[];
	expect(entries).toHaveLength(1);
	const entry = entries[0].action as Obj;
	expect(entry.actionRid).toBe(actionRid);
	expect((entry.actionAttribution as Obj).createdBy).toBe(operator.id);
	expect((entries[0].sideEffects as Obj[]).map((effect) => effect.kind)).toEqual([
		"webhook",
		"notification",
	]);

	const reverted = await call(operator, actionsService, "/actions/api/actions/revert", {
		actionRid,
	});
	expect(reverted.data.type).toBe("success");
	expect(await airport(code)).toBeUndefined();
	await settleActionWrites();
});

test("a failing pre writeback webhook blocks the write", async () => {
	const code = `R${suffix}`.toUpperCase();
	rejectPre = true;
	received.length = 0;
	const applied = await call(operator, actionsService, "/actions/api/actions", {
		actionTypeRid,
		parameters: { [param("code")]: code, [param("city")]: "Nowhere" },
	});
	rejectPre = false;
	expect(applied.status).toBe(400);
	expect(applied.data.errorName).toBe("Actions:SynchronousWebhookFailed");
	expect(received.some((entry) => entry.path === "/post")).toBe(false);
	expect(await airport(code)).toBeUndefined();
});

test("user criteria and the public api report submission criteria per user", async () => {
	const path = "/actions/api/actions/validate-actions-user-criteria-for-user";
	const ok = await call(operator, actionsService, path, { actionTypeRids: [actionTypeRid] });
	expect((ok.data.results as Obj)[actionTypeRid]).toEqual({ type: "valid", valid: {} });
	const denied = await call(outsider, actionsService, path, { actionTypeRids: [actionTypeRid] });
	expect((denied.data.results as Obj)[actionTypeRid]).toEqual({
		type: "invalid",
		invalid: {
			failedCriteria: [{ ruleId: "crew", failureMessage: "Only the crew can add airports" }],
		},
	});

	const v2 = `/api/v2/ontologies/fossantir/actions/${apiName}/validate`;
	const parameters = { code: "ZZZ", city: "Nope" };
	const operatorView = await call(operator, ontologyV2ActionsService, v2, { parameters });
	expect(operatorView.data.submissionCriteria).toEqual([{ result: "VALID" }]);
	const outsiderView = await call(outsider, ontologyV2ActionsService, v2, { parameters });
	expect(outsiderView.data.result).toBe("INVALID");
	expect(outsiderView.data.submissionCriteria).toEqual([
		{ result: "INVALID", configuredFailureMessage: "Only the crew can add airports" },
	]);
});
