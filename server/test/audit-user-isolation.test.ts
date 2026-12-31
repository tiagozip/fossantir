import { beforeAll, expect, test } from "bun:test";
import { createUser } from "../lib/accounts";
import { type CurrentUser, userContext } from "../lib/current-user";
import { dispatch, loadServices } from "../router";
import { addExecution } from "../services/_logic-execution-store";
import { monitorEvents } from "../services/object-sentinel";

let owner: CurrentUser;
let other: CurrentUser;

beforeAll(async () => {
	await loadServices();
	const suffix = crypto.randomUUID().slice(0, 8);
	const [a, b] = await Promise.all(["owner", "other"].map((name) => createUser({ username: `iso-${name}-${suffix}`, isAdmin: false })));
	const as = (user: { id: string; username: string }): CurrentUser => ({ id: user.id, username: user.username, displayName: user.username, email: "", isAdmin: false });
	owner = as(a);
	other = as(b);
});

const send = async (user: CurrentUser, method: string, path: string, value?: unknown) => {
	const url = new URL(`http://localhost${path}`);
	const response = await userContext.run(user, () => dispatch(new Request(url, { method, headers: { "content-type": "application/json" }, body: value === undefined ? undefined : JSON.stringify(value) }), url, url.pathname));
	if (!response) throw new Error(`unhandled ${method} ${path}`);
	return response;
};
const sentinel = "/object-sentinel/api";
const alert = `${sentinel}/time-series/alert/v0`;

const monitorIn = async (groupRid: string, logic: unknown = {}, metadata = {}) =>
	(await (await send(owner, "POST", `${sentinel}/registry/v0/monitors`, { name: "mine", logic, metadata: { monitorGroupRid: groupRid, ...metadata } })).json()).locator.rid as string;

test("another user cannot change a monitor group's template instances", async () => {
	const groupRid = `group-${crypto.randomUUID()}`;
	const rid = await monitorIn(groupRid);
	const instances = { logicVersion: 1, templateInstances: [{ instanceId: "a", monitorRid: rid }] };
	expect((await send(owner, "POST", `${alert}/streaming/update-template-instances/v3/${groupRid}`, instances)).status).toBe(204);
	for (const version of ["", "v3/"]) {
		expect((await send(other, "POST", `${alert}/streaming/update-template-instances/${version}${groupRid}`, { logicVersion: 9, templateInstances: [] })).status).toBe(404);
	}
	expect((await send(other, "POST", `${alert}/streaming/update-template-instances/v2/${groupRid}/version/3`, { binary: true })).status).toBe(404);
	expect((await send(other, "POST", `${alert}/streaming/update-template-instances/mark-complete/${groupRid}`, { logicVersion: 1 })).status).toBe(404);
	expect((await send(other, "POST", `${alert}/group/remove`, { monitorRid: rid, monitorGroupRid: groupRid })).status).toBe(404);
	const kept = await (await send(owner, "POST", `${alert}/streaming/get-template-instances/v3/${groupRid}`, {})).json();
	expect(kept).toMatchObject({ logicVersion: 1, complete: false, templateInstances: [{ instanceId: "a" }] });
});

test("a group without monitors stays with the user who wrote it", async () => {
	const groupRid = `group-${crypto.randomUUID()}`;
	expect((await send(owner, "POST", `${alert}/streaming/update-template-instances/${groupRid}`, { logicVersion: 1, templateInstances: [{ instanceId: "a" }] })).status).toBe(204);
	expect((await send(other, "POST", `${alert}/streaming/get-template-instances/${groupRid}`, {})).status).toBe(404);
	expect((await send(owner, "POST", `${alert}/streaming/get-template-instances/${groupRid}`, {})).status).toBe(200);
});

test("another user cannot replay a monitor or reset its output", async () => {
	const metadata = { rootObjectTypeRid: `root-${crypto.randomUUID()}`, outputObjectTypeRid: "alerts", outputDatasetRid: "output" };
	const rid = await monitorIn("replay", { type: "timeSeries", timeSeries: { objectSetRid: "missing", condition: { type: "threshold", operator: "ABOVE", value: 1 } } }, metadata);
	const before = monitorEvents.get(rid);
	const window = { replayWindow: { type: "fullReplay", fullReplay: {} }, replaySemantic: "RESET_OUTPUT_ON_REPLAY" };
	expect((await send(other, "POST", `${alert}/streaming/replay`, { monitorRid: rid, ...window })).status).toBe(404);
	expect((await send(other, "POST", `${alert}/streaming/replay`, { ...metadata, ...window })).status).toBe(404);
	expect((await send(owner, "POST", `${alert}/streaming/replay`, { monitorRid: rid, ...window })).status).toBe(400);
	expect(monitorEvents.get(rid)).toEqual(before);
});

test("a rendered preview belongs to the user who submitted it", async () => {
	const base = "/resource-renderer/api";
	const rid = await (await send(owner, "POST", `${base}/render/submit`, { title: "private", text: "secret" })).json();
	expect((await send(other, "GET", `${base}/render/${rid}/status`)).status).toBe(404);
	expect((await send(other, "GET", `${base}/render/${rid}/download`)).status).toBe(404);
	expect((await send(other, "PUT", `${base}/render/${rid}/cancel`)).status).toBe(404);
	expect((await send(other, "GET", `${base}/${rid}/stream`)).status).toBe(404);
	expect((await send(owner, "GET", `${base}/render/${rid}/download`)).status).toBe(200);
});

test("execution pages include the executed version", async () => {
	const logicRid = `ri.eddie.main.logic.${crypto.randomUUID()}`;
	addExecution({ executionId: crypto.randomUUID(), logicRid, functionId: "f", versionId: "v7", userId: owner.id, executionStartTimestamp: new Date().toISOString(), arguments: {}, debugMessages: [] });
	const path = `/eddie-logic-executor/api/telemetry/get-executions-page-for-function/${logicRid}/f`;
	const page = await (await send(owner, "POST", path, { pageSize: 20 })).json();
	expect(page.executions[0].versionId).toBe("v7");
});
