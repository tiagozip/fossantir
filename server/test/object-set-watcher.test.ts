import { expect, test } from "bun:test";
import type { ServerWebSocket } from "bun";
import type { Ctx } from "../router";
import objectSetWatcher, {
	objectSetWatcherSocketData,
} from "../services/object-set-watcher";

const request = (path: string, body: unknown): Ctx => {
	const url = new URL(`http://localhost${path}`);
	return {
		path,
		url,
		method: "POST",
		req: new Request(url, { method: "POST", body: JSON.stringify(body) }),
		body: async () => body,
	};
};

test("batchEnableWatcher accepts the direct api route", async () => {
	const res = await objectSetWatcher.handle(
		request("/object-set-watcher/api/batchEnableWatcher", {
			requests: ["ri.object-set.main.set.1"],
			ontologyBranchRid: "ri.ontology.branch.main.master",
		}),
	);

	expect(res?.status).toBe(204);
});

test("batchEnableWatcher accepts the conjure service route", async () => {
	const res = await objectSetWatcher.handle(
		request("/object-set-watcher/api/object-set-watcher/batchEnableWatcherV2", {
			requests: [{ objectSet: "ri.object-set.main.set.2" }],
		}),
	);

	expect(res?.status).toBe(204);
});

test("batchEnableWatcher rejects invalid bodies", async () => {
	const res = await objectSetWatcher.handle(
		request("/object-set-watcher/api/batchEnableWatcher", {
			requests: "ri.object-set.main.set.1",
		}),
	);

	expect(res?.status).toBe(400);
	expect(await res?.json()).toMatchObject({
		errorName: "ObjectSetWatchService:InvalidRequest",
	});
});

test("object-set-watcher websocket acknowledges subscriptions", () => {
	const sent: string[] = [];
	const socket = {
		data: objectSetWatcherSocketData(),
		send(message: string) {
			sent.push(message);
		},
	} as unknown as ServerWebSocket<unknown>;

	socket.data.message?.(
		socket,
		JSON.stringify({
			id: "request-1",
			requests: [
				{
					objectSet: "ri.object-set.main.set.1",
					objectSetContext: { ontologyBranchRid: "branch" },
				},
			],
		}),
	);

	expect(sent).toHaveLength(1);
	expect(JSON.parse(sent[0])).toMatchObject({
		type: "subscribeResponses",
		subscribeResponses: {
			id: "request-1",
			responses: [
				{
					type: "success",
					success: {
						id: expect.stringMatching(/^ri\.object-set-watcher\.main\.subscription\.\d+$/),
					},
				},
			],
		},
	});
});
